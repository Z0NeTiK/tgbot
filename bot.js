let Telegraf, Markup;
try {
    const telegraf = require('telegraf');
    Telegraf = telegraf.Telegraf;
    Markup = telegraf.Markup;
} catch (e) {
    console.error('Ошибка: не найден модуль telegraf. Выполните в папке с ботом: npm install telegraf');
    process.exit(1);
}

console.log('Скрипт запущен. Загрузка...');

// Прокси для обхода блокировки Telegram. Оставьте пустым, если не нужен.
// Форматы: 'http://ip:port' или 'socks5://ip:port' (для SOCKS установите: npm install socks-proxy-agent)
const PROXY_URL = process.env.BOT_PROXY || process.env.HTTPS_PROXY || '127.0.0.1:1080';

// Укажите ваш токен бота и ссылку на канал с портфолио/канал для проверки подписки
const BOT_TOKEN = '8708131756:AAEn882jzgtE7sQrcLGoN6IAX6bdRlm1-L4';
const PORTFOLIO_LINK = 'https://t.me/retraksss';
// username или ID канала, на который должна быть подписка
const REQUIRED_CHANNEL = '-1003638075889'; // @username канала (не ссылка, не user ID)

function createBot() {
    const options = {};
    if (PROXY_URL) {
        try {
            if (PROXY_URL.startsWith('socks')) {
                const { SocksProxyAgent } = require('socks-proxy-agent');
                options.telegram = { agent: new SocksProxyAgent(PROXY_URL) };
                console.log('Используется SOCKS-прокси.');
            } else {
                const { HttpsProxyAgent } = require('https-proxy-agent');
                options.telegram = { agent: new HttpsProxyAgent(PROXY_URL) };
                console.log('Используется HTTP(S)-прокси.');
            }
        } catch (e) {
            console.warn('Прокси задан, но модуль не установлен. Установите: npm install https-proxy-agent socks-proxy-agent');
        }
    }
    return new Telegraf(BOT_TOKEN, options);
}

const bot = createBot();

// Временное хранилище для бронирования слотов
let bookings = {};

// Генерация списка свободных слотов до конца текущего месяца (ПН-ПТ, с 8:00 до 20:00, каждый час)
function generateFreeSlots() {
    const slots = [];
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth(); // 0-based (0 = Jan)
    const today = now.getDate();

    // Получить последний день месяца
    const lastDay = new Date(currentYear, currentMonth + 1, 0).getDate();

    for (let day = today; day <= lastDay; day++) {
        const date = new Date(currentYear, currentMonth, day);
        const weekday = date.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday

        // Только понедельник-пятница (1-5)
        if (weekday >= 1 && weekday <= 5) {
            for (let hour = 8; hour < 20; hour++) {
                const slotDate = new Date(currentYear, currentMonth, day, hour, 0, 0);
                const yyyy = slotDate.getFullYear();
                const mm = `${slotDate.getMonth() + 1}`.padStart(2, '0');
                const dd = `${slotDate.getDate()}`.padStart(2, '0');
                const hh = `${slotDate.getHours()}`.padStart(2, '0');
                const min = '00';
                // Пример слота: "2024-07-08 09:00"
                slots.push(`${yyyy}-${mm}-${dd} ${hh}:${min}`);
            }
        }
    }
    return slots;
}

let freeSlots = generateFreeSlots();

// Middleware для проверки подписки на канал
async function checkSubscription(ctx, next) {
    try {
        const userId = ctx.from && ctx.from.id;
        // Если нет userId — всё равно показываем меню, чтобы пользователь не оставался без ответа
        if (!userId) {
            return next();
        }

        let status = null;
        try {
            const memberInfo = await ctx.telegram.getChatMember(REQUIRED_CHANNEL, userId);
            status = memberInfo.status;
        } catch (e) {
            // Публичные каналы: "member list is inaccessible" — Telegram не даёт проверить подписку. Пропускаем проверку.
            if (e.message && e.message.includes('member list is inaccessible')) {
                return next();
            }
            console.warn('Проверка подписки не удалась:', e.message);
            return next();
        }

        if (status === "creator" || status === "administrator" || status === "member") {
            return next();
        }

        await ctx.reply(
            `Пожалуйста, подпишитесь на наш канал, чтобы пользоваться ботом:\n${PORTFOLIO_LINK}`,
            Markup.inlineKeyboard([
                [Markup.button.url('📸 Перейти в Портфолио', PORTFOLIO_LINK)],
                [Markup.button.callback('Проверить подписку', 'check_sub')]
            ])
        );
    } catch (err) {
        console.error('Ошибка в checkSubscription:', err);
        // В случае любой ошибки — показываем главное меню
        return next();
    }
}

// Используем middleware для всех основных команд
bot.start(checkSubscription, sendMainMenu);
bot.action('book', checkSubscription, handleBookAction);

// Кнопка "Проверить подписку"
bot.action('check_sub', checkSubscription, async (ctx) => {
    // Если успешно прошло — значит подписка есть, показываем основное меню
    await sendMainMenu(ctx);
});

// Основное меню
async function sendMainMenu(ctx) {
    await ctx.reply(
        'Добро пожаловать! Я бот для записи на ногти. Выберите действие:',
        Markup.inlineKeyboard([
            [Markup.button.callback('📝 Запись', 'book')],
            [Markup.button.url('📸 Портфолио', PORTFOLIO_LINK)]
        ])
    );
}

// Обработка кнопки "Запись": показываем доступные слоты
async function handleBookAction(ctx) {
    const buttons = freeSlots
        .filter(slot => !Object.values(bookings).includes(slot))
        .map(slot => [Markup.button.callback(slot, 'slot_' + slot)]);

    if (buttons.length === 0) {
        return ctx.reply('Извините, свободных слотов не найдено.');
    }

    await ctx.reply(
        'Выберите свободную дату и время:',
        Markup.inlineKeyboard(buttons)
    );
    await ctx.answerCbQuery();
}

// Обработка выбора слота пользователем
function onSlotAction(slot) {
    return async (ctx) => {
        const userId = ctx.from && ctx.from.id;
        let canBook = false;
        try {
            const memberInfo = await ctx.telegram.getChatMember(REQUIRED_CHANNEL, userId);
            canBook = ["creator", "administrator", "member"].includes(memberInfo.status);
        } catch (e) {
            // "member list is inaccessible" у публичных каналов — проверка невозможна, разрешаем запись
            if (e.message && e.message.includes('member list is inaccessible')) {
                canBook = true;
            }
        }
        if (!canBook) {
            await ctx.reply(
                `Пожалуйста, подпишитесь на наш канал, чтобы записаться:\n${PORTFOLIO_LINK}`,
                Markup.inlineKeyboard([
                    [Markup.button.url('📸 Перейти в Портфолио', PORTFOLIO_LINK)],
                    [Markup.button.callback('Проверить подписку', 'check_sub')]
                ])
            );
            await ctx.answerCbQuery('Сначала подпишитесь на канал!', {show_alert: true});
            return;
        }

        // Проверка - не занят ли слот другим пользователем
        if (Object.values(bookings).includes(slot)) {
            await ctx.answerCbQuery('Этот слот уже занят.', { show_alert: true });
            return;
        }

        bookings[ctx.from.id] = slot;

        await ctx.reply(`Вы успешно записаны на ${slot}. Спасибо!`);
        await ctx.answerCbQuery();
    };
}

// Динамически регистрируем действия для слотов
function registerSlotActions(slots) {
    slots.forEach(slot => {
        bot.action('slot_' + slot, onSlotAction(slot));
    });
}

registerSlotActions(freeSlots);

// Если потребуется обновить freeSlots позже, нужно перерегистрировать действия!
/*
freeSlots = generateFreeSlots();
registerSlotActions(freeSlots);
*/

// Ловим ошибки, чтобы бот не падал молча и пользователь мог получить ответ
bot.catch((err, ctx) => {
    console.error('Ошибка бота:', err);
    try {
        ctx.reply('Произошла ошибка. Попробуйте ещё раз или напишите /start.').catch(() => {});
    } catch (e) {}
});

(async () => {
    try {
        console.log('Подключение к Telegram...');
        await bot.launch();
        console.log('Бот для записи на ногти запущен! Нажмите Ctrl+C для остановки.');
    } catch (err) {
        console.error('Не удалось запустить бота:', err.message || err);
        if (err.response) console.error('Ответ API:', err.response.description);
        process.exit(1);
    }
})();
