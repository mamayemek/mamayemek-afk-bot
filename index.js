
const mineflayer = require('mineflayer');
const mc = require('minecraft-protocol');
const fs = require('fs');
const os = require('os');
const { keep_alive, app } = require('./keep_alive');

// ==============================
// EXPRESS
// ==============================

app.use(require('express').json());
keep_alive();

// ==============================
// CONFIG
// ==============================

const rawdata = fs.readFileSync('config.json', 'utf8');
const data = JSON.parse(rawdata);

const host = data.ip;
const port = parseInt(data.port) || 25565;
const username = data.name;
const version = data.version || '1.20.1';

let botActive = false;
let bot = null;
let reconnectTimer = null;
let manuallyStopped = false;

// CPU ölçümü
let previousCpu = process.cpuUsage();
let previousCpuTime = process.hrtime.bigint();

// ==============================
// SOHBET SİSTEMİ
// ==============================

function getCurrentTime() {
    return new Date().toLocaleTimeString('tr-TR', {
        timeZone: 'Europe/Istanbul',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    });
}

function readChatMessages() {
    if (!fs.existsSync('chat.json')) return [];

    try {
        const messages = JSON.parse(
            fs.readFileSync('chat.json', 'utf8')
        );

        return Array.isArray(messages) ? messages : [];
    } catch (e) {
        return [];
    }
}

function saveChatMessage(user, message) {
    if (!message || !String(message).trim()) return;

    const messages = readChatMessages();

    messages.push({
        user: String(user || 'Sunucu'),
        msg: String(message).trim(),
        time: getCurrentTime()
    });

    try {
        fs.writeFileSync(
            'chat.json',
            JSON.stringify(messages.slice(-200))
        );
    } catch (e) {
        console.log('Sohbet kaydetme hatası:', e.message);
    }
}

// Minecraft renk kodlarını temizle
function cleanMinecraftText(text) {
    return String(text || '')
        .replace(/§[0-9a-fk-or]/gi, '')
        .replace(/\u001b\[[0-9;]*m/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

// Oyuncu mesajını ayıkla
function parseVisibleChat(text) {
    const message = cleanMinecraftText(text);

    if (!message) return null;

    // <oyuncu> >> mesaj
    const patterns = [
        /<([^<>]+)>\s*>>\s*(.*)$/,
        /<([^<>]+)>\s*>\s*(.*)$/,
        /<([^<>]+)>\s*:\s*(.*)$/
    ];

    for (const pattern of patterns) {
        const match = message.match(pattern);

        if (match) {
            return {
                user: match[1].trim(),
                msg: match[2].trim()
            };
        }
    }

    return null;
}

function sendBotChat(message, saveMessage = true) {
    if (!bot || !botActive || !message) return false;

    try {
        bot.chat(message);

        if (saveMessage) {
            saveChatMessage(bot.username || username, message);
        }

        return true;
    } catch (e) {
        console.log('Mesaj gönderme hatası:', e.message);
        return false;
    }
}

// ==============================
// YENİDEN BAĞLANMA
// ==============================

function scheduleReconnect(delay = 5000) {
    if (manuallyStopped || reconnectTimer) return;

    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        checkAndConnect();
    }, delay);
}

// ==============================
// BOT OLUŞTUR
// ==============================

function createBot() {
    if (botActive) return;

    botActive = true;
    manuallyStopped = false;

    let connected = false;
    let botEnded = false;

    let movementEnabled = false;
    let isMoving = false;

    let movementTimer = null;
    let actionTimer = null;
    let groundTimer = null;

    bot = mineflayer.createBot({
        host: host,
        port: port,
        username: username,
        version: version,
        physicsEnabled: true
    });

    const currentBot = bot;

    // ==============================
    // HAREKET KONTROLLERİ
    // ==============================

    function stopAllMovement() {
        if (!currentBot) return;

        [
            'forward',
            'back',
            'left',
            'right',
            'jump',
            'sneak',
            'sprint'
        ].forEach(control => {
            try {
                currentBot.setControlState(control, false);
            } catch (e) {}
        });
    }

    function stopMovementTimers() {
        if (movementTimer) {
            clearTimeout(movementTimer);
            movementTimer = null;
        }

        if (actionTimer) {
            clearTimeout(actionTimer);
            actionTimer = null;
        }
    }

    function releaseMovement() {
        if (actionTimer) {
            clearTimeout(actionTimer);
            actionTimer = null;
        }

        stopAllMovement();
        isMoving = false;
    }

    function randomWait() {
        return Math.floor(Math.random() * 12000) + 8000;
    }

    // ==============================
    // HAREKET SİSTEMİ
    // ==============================

    function scheduleMovement(delay = randomWait()) {
        if (
            !botActive ||
            !connected ||
            !movementEnabled ||
            botEnded ||
            movementTimer
        ) {
            return;
        }

        movementTimer = setTimeout(() => {
            movementTimer = null;

            if (
                !botActive ||
                !connected ||
                !currentBot.entity ||
                botEnded
            ) {
                return;
            }

            if (!currentBot.entity.onGround) {
                scheduleMovement(500);
                return;
            }

            const yaw = currentBot.entity.yaw;

            const targetYaw =
                yaw + (Math.random() * 1.5) - 0.75;

            const targetPitch =
                (Math.random() * 0.4) - 0.2;

            try {
                currentBot.look(
                    targetYaw,
                    targetPitch,
                    false
                );
            } catch (e) {}

            if (Math.random() < 0.3) {
                scheduleMovement(randomWait());
                return;
            }

            const actions = [
                'forward',
                'forward',
                'forward',
                'back',
                'left',
                'right'
            ];

            const action = actions[
                Math.floor(Math.random() * actions.length)
            ];

            const duration =
                Math.floor(Math.random() * 2500) + 1500;

            try {
                if (
                    action === 'forward' &&
                    Math.random() < 0.4
                ) {
                    currentBot.setControlState('sprint', true);
                }

                currentBot.setControlState(action, true);
                isMoving = true;

            } catch (e) {
                releaseMovement();
                scheduleMovement(1000);
                return;
            }

            actionTimer = setTimeout(() => {
                actionTimer = null;

                releaseMovement();
                scheduleMovement(randomWait());

            }, duration);

        }, delay);
    }

    // ==============================
    // FİZİK KONTROLÜ
    // ==============================

    currentBot.on('physicsTick', () => {
        if (
            !botActive ||
            !connected ||
            !currentBot.entity ||
            botEnded
        ) {
            return;
        }

        if (!currentBot.entity.onGround && isMoving) {
            console.log('Bot havada, hareket durduruldu.');

            releaseMovement();
            scheduleMovement(500);
            return;
        }

        if (
            currentBot.entity.onGround &&
            movementEnabled &&
            !isMoving &&
            !movementTimer
        ) {
            scheduleMovement(randomWait());
        }
    });

    // ==============================
    // YERE İNMEYİ BEKLE
    // ==============================

    function waitForGround() {
        if (
            !currentBot ||
            !currentBot.entity ||
            !botActive ||
            botEnded
        ) {
            return;
        }

        if (currentBot.entity.onGround) {
            connected = true;
            movementEnabled = true;

            console.log('Bot yere indi. Hareket sistemi aktif.');

            scheduleMovement(3000);
        } else {
            groundTimer = setTimeout(waitForGround, 500);
        }
    }

    // ==============================
    // OYUNCU SOHBETİ
    // ==============================

    // Mineflayer'ın standart oyuncu sohbeti
    currentBot.on('chat', (playerName, message) => {
        if (!playerName || !message) return;

        if (playerName === currentBot.username) return;

        console.log(`[Oyuncu] ${playerName}: ${message}`);

        saveChatMessage(playerName, message);
    });

    // Sunucuda ekranda görünen sohbet biçimi
    currentBot.on('messagestr', (message, position) => {
        if (!message) return;

        const visibleMessage = cleanMinecraftText(message);

        if (!visibleMessage) return;

        // Önce oyuncu mesajı olup olmadığını kontrol et
        const parsed = parseVisibleChat(visibleMessage);

        if (parsed) {
            console.log(
                `[Oyuncu Mesajı] ${parsed.user}: ${parsed.msg}`
            );

            saveChatMessage(parsed.user, parsed.msg);
            return;
        }

        // Sohbet kanalındaki tanınmayan mesajları
        // yanlışlıkla Sunucu olarak kaydetme.
        if (String(position || '') === 'chat') {
            console.log(
                '[CHAT DEBUG]',
                JSON.stringify(visibleMessage),
                'POSITION:',
                position
            );
            return;
        }

        if (String(position || '') === 'game_info') return;

        console.log(`[Sunucu] ${visibleMessage}`);

        saveChatMessage('Sunucu', visibleMessage);
    });

    // ==============================
    // SUNUCU MESAJLARI
    // ==============================

    currentBot.on('message', (jsonMsg, position) => {
        try {
            if (!jsonMsg) return;

            const messagePosition = String(position || '');

            // Oyuncu sohbetini messagestr / chat event'i işler.
            if (messagePosition === 'chat') return;
            if (messagePosition === 'game_info') return;

            const message = cleanMinecraftText(
                jsonMsg.toString()
            );

            if (!message) return;

            const parsed = parseVisibleChat(message);

            if (parsed) {
                saveChatMessage(parsed.user, parsed.msg);
                return;
            }

            console.log(`[Sunucu Mesajı] ${message}`);

            saveChatMessage('Sunucu', message);

        } catch (e) {
            console.log('Sistem mesajı okunamadı:', e.message);
        }
    });

    // ==============================
    // OYUNCU GİRİŞ / ÇIKIŞ
    // ==============================

    currentBot.on('playerJoined', (player) => {
        if (!player || !player.username) return;

        const message = `${player.username} sunucuya katıldı.`;

        console.log(message);
        saveChatMessage('Sunucu', message);
    });

    currentBot.on('playerLeft', (player) => {
        if (!player || !player.username) return;

        const message = `${player.username} sunucudan ayrıldı.`;

        console.log(message);
        saveChatMessage('Sunucu', message);
    });

    // ==============================
    // HASAR ALMA
    // ==============================

    currentBot.on('entityHurt', (entity) => {
        if (entity !== currentBot.entity) return;

        console.log('Bot hasar aldı.');

        releaseMovement();

        if (
            currentBot.entity &&
            currentBot.entity.onGround
        ) {
            scheduleMovement(1500);
        }
    });

    // ==============================
    // LOGIN
    // ==============================

    currentBot.on('login', () => {
        console.log('Sunucuya giriş yapıldı.');
    });

    // ==============================
    // SPAWN
    // ==============================

    currentBot.on('spawn', () => {
        connected = false;
        movementEnabled = false;

        stopMovementTimers();
        releaseMovement();

        console.log('Spawn olundu.');

        if (groundTimer) {
            clearTimeout(groundTimer);
            groundTimer = null;
        }

        groundTimer = setTimeout(waitForGround, 6000);
    });

    // ==============================
    // HATA
    // ==============================

    currentBot.on('error', (err) => {
        console.log('Hata:', err.message);
    });

    // ==============================
    // BAĞLANTI KESİLDİ
    // ==============================

    currentBot.on('end', () => {
        if (botEnded) return;

        botEnded = true;
        botActive = false;
        connected = false;
        movementEnabled = false;

        stopMovementTimers();

        if (groundTimer) {
            clearTimeout(groundTimer);
            groundTimer = null;
        }

        releaseMovement();

        if (bot === currentBot) {
            bot = null;
        }

        console.log('Bot bağlantısı kesildi.');

        if (!manuallyStopped) {
            console.log('5 saniye sonra tekrar bağlanılacak...');
            scheduleReconnect(5000);
        }
    });
}

// ==============================
// BAĞLANTI KONTROLÜ
// ==============================

function checkAndConnect() {
    if (botActive || manuallyStopped) return;

    mc.ping(
        {
            host: host,
            port: port,
            closeTimeout: 8000
        },
        (err) => {
            if (!err) {
                createBot();
            } else {
                console.log('Sunucu kapalı, tekrar denenecek...');
                scheduleReconnect(10000);
            }
        }
    );
}

// İlk bağlantı
checkAndConnect();

// 60 saniyede bir kontrol
setInterval(() => {
    if (!botActive && !manuallyStopped) {
        checkAndConnect();
    }
}, 60000);

// ==============================
// API ROUTES
// ==============================

// OYUNCULAR

app.get('/api/players', (req, res) => {
    res.header('Access-Control-Allow-Origin', '*');

    res.json(
        bot && bot.players
            ? {
                onlineCount: Object.keys(bot.players).length,
                players: Object.keys(bot.players)
            }
            : {
                onlineCount: 0,
                players: []
            }
    );
});

// BOT DURUMU

app.get('/api/status', (req, res) => {
    res.header('Access-Control-Allow-Origin', '*');

    res.json({
        active: botActive
    });
});

// SOHBET GEÇMİŞİ

app.get('/api/chat', (req, res) => {
    res.header('Access-Control-Allow-Origin', '*');

    res.json(readChatMessages());
});

// SOHBET MESAJI GÖNDER

app.post('/api/send-chat', (req, res) => {
    res.header('Access-Control-Allow-Origin', '*');

    const { message } = req.body;

    if (
        bot &&
        botActive &&
        typeof message === 'string' &&
        message.trim()
    ) {
        const sent = sendBotChat(message.trim());

        if (sent) {
            res.json({ status: 'Başarılı' });
        } else {
            res.status(500).json({ status: 'Gönderilemedi' });
        }
    } else {
        res.status(400).json({ status: 'Hata' });
    }
});

// BOT BAŞLAT

app.post('/api/start', (req, res) => {
    res.header('Access-Control-Allow-Origin', '*');

    manuallyStopped = false;

    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }

    if (!botActive) {
        checkAndConnect();

        res.json({
            message: 'Başlatma denendi'
        });
    } else {
        res.json({
            message: 'Zaten aktif'
        });
    }
});

// BOT DURDUR

app.post('/api/stop', (req, res) => {
    res.header('Access-Control-Allow-Origin', '*');

    manuallyStopped = true;

    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }

    if (bot) {
        bot.quit();
        botActive = false;

        res.json({
            message: 'Durduruldu'
        });
    } else {
        res.json({
            message: 'Bot zaten kapalı'
        });
    }
});

// CPU VE RAM

app.get('/api/metrics', (req, res) => {
    res.header('Access-Control-Allow-Origin', '*');

    const currentCpu = process.cpuUsage();
    const currentTime = process.hrtime.bigint();

    const elapsed =
        Number(currentTime - previousCpuTime) / 1e9;

    const cpuElapsed = (
        currentCpu.user - previousCpu.user +
        currentCpu.system - previousCpu.system
    ) / 1e6;

    const cpuPercent = elapsed > 0
        ? Math.min(100, Math.round(cpuElapsed / elapsed * 100))
        : 0;

    previousCpu = currentCpu;
    previousCpuTime = currentTime;

    const memoryUsedMb = Math.round(
        process.memoryUsage().rss / 1024 / 1024
    );

    const memoryTotalMb = Math.round(
        os.totalmem() / 1024 / 1024
    );

    res.json({
        cpuPercent,
        memoryUsedMb,
        memoryTotalMb
    });
});

// BOTU YENİDEN BAĞLA

app.post('/api/reconnect', (req, res) => {
    res.header('Access-Control-Allow-Origin', '*');

    if (botActive && bot) {
        manuallyStopped = true;
        botActive = false;

        bot.quit();

        manuallyStopped = false;
        scheduleReconnect(2000);

        res.json({
            status: 'success',
            message: 'Bot yeniden bağlanıyor.'
        });
    } else {
        manuallyStopped = false;
        checkAndConnect();

        res.json({
            status: 'success',
            message: 'Bağlantı deneniyor.'
        });
    }
});
