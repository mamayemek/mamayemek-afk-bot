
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
        console.log('Chat geçmişi okunamadı:', e.message);
        return [];
    }
}

function saveChatMessage(user, message) {
    if (message === undefined || message === null) return;

    const cleanMessage = String(message).trim();

    if (!cleanMessage) return;

    const messages = readChatMessages();

    messages.push({
        user: String(user || 'Sunucu'),
        msg: cleanMessage,
        time: getCurrentTime()
    });

    try {
        fs.writeFileSync(
            'chat.json',
            JSON.stringify(messages.slice(-200), null, 2)
        );
    } catch (e) {
        console.log('Sohbet kaydetme hatası:', e.message);
    }
}

// Bot mesajı gönderme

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
// MESAJ GÖNDERENİNİ AYIKLAMA
// ==============================

function parseVisibleChat(message) {
    const text = String(message || '').trim();

    if (!text) {
        return {
            user: 'Sunucu',
            msg: ''
        };
    }

    // <Oyuncu> Mesaj
    let match = text.match(/^<([^>]+)>\s*(.*)$/);

    if (match) {
        return {
            user: match[1],
            msg: match[2]
        };
    }

    // [VIP] Oyuncu: Mesaj
    match = text.match(
        /^(?:\[([^\]]+)\]\s*)?([A-Za-z0-9_]{1,16})\s*:\s*(.*)$/
    );

    if (match) {
        return {
            user: match[2],
            msg: match[3]
        };
    }

    // [VIP] Oyuncu » Mesaj
    match = text.match(
        /^(?:\[([^\]]+)\]\s*)?([A-Za-z0-9_]{1,16})\s*[»›»>]\s*(.*)$/
    );

    if (match) {
        return {
            user: match[2],
            msg: match[3]
        };
    }

    // [VIP] Oyuncu: veya Oyuncu » gibi özel formatlar
    return {
        user: 'Sunucu',
        msg: text
    };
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
    if (botActive || manuallyStopped) return;

    botActive = true;

    let connected = false;
    let movementTimeout = null;
    let botEnded = false;

    bot = mineflayer.createBot({
        host,
        port,
        username,
        version,
        physicsEnabled: true
    });

    const currentBot = bot;

    // ==============================
    // HAREKETLERİ DURDUR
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

    // ==============================
    // RASTGELE HAREKET
    // ==============================

    function randomMovement() {
        if (
            !botActive ||
            !connected ||
            !currentBot.entity
        ) {
            return;
        }

        const waitTime =
            Math.floor(Math.random() * 12000) + 8000;

        movementTimeout = setTimeout(() => {
            if (
                !botActive ||
                !connected ||
                !currentBot.entity
            ) {
                return;
            }

            const currentYaw = currentBot.entity.yaw;

            const targetYaw =
                currentYaw + (Math.random() * 1.5) - 0.75;

            const targetPitch =
                (Math.random() * 0.6) - 0.3;

            currentBot.look(targetYaw, targetPitch, false);

            if (Math.random() < 0.3) {
                randomMovement();
                return;
            }

            const moveDuration =
                Math.floor(Math.random() * 2500) + 1500;

            const actions = [
                'forward',
                'forward',
                'forward',
                'back',
                'left',
                'right'
            ];

            const action =
                actions[Math.floor(Math.random() * actions.length)];

            if (action === 'forward' && Math.random() < 0.4) {
                currentBot.setControlState('sprint', true);
            }

            currentBot.setControlState(action, true);

            const midLookTimeout = setTimeout(() => {
                if (
                    !botActive ||
                    !connected ||
                    !currentBot.entity
                ) {
                    return;
                }

                currentBot.look(
                    targetYaw + (Math.random() * 0.4) - 0.2,
                    targetPitch,
                    false
                );
            }, moveDuration / 2);

            movementTimeout = setTimeout(() => {
                clearTimeout(midLookTimeout);
                stopAllMovement();
                randomMovement();
            }, moveDuration);

        }, waitTime);
    }

    function waitForGround() {
        if (
            !currentBot ||
            !currentBot.entity ||
            !botActive
        ) {
            return;
        }

        if (currentBot.entity.onGround) {
            connected = true;

            console.log('Yerde, hareketler başlatıldı!');

            randomMovement();
        } else {
            setTimeout(waitForGround, 500);
        }
    }

    // ==============================
    // OYUNCU SOHBETİ
    // ==============================

    currentBot.on('chat', (playerName, message) => {
        try {
            if (!playerName || !message) return;

            if (playerName === currentBot.username) return;

            console.log(`[Oyuncu] ${playerName}: ${message}`);

            saveChatMessage(playerName, message);

        } catch (e) {
            console.log('Oyuncu sohbeti hatası:', e.message);
        }
    });

    // ==============================
    // EKRANDA GÖRÜNEN TÜM MESAJLAR
    // ==============================

    currentBot.on('messagestr', (message, position, jsonMsg) => {
        try {
            if (!message) return;

            const visibleMessage = String(message).trim();

            if (!visibleMessage) return;

            const messagePosition = String(position || '');

            // Action bar mesajlarını alma.
            if (messagePosition === 'game_info') return;

            const parsed = parseVisibleChat(visibleMessage);

            if (!parsed.msg) return;

            console.log(
                `[Görünen Mesaj] ${parsed.user}: ${parsed.msg}`
            );

            saveChatMessage(parsed.user, parsed.msg);

        } catch (e) {
            console.log('Görünen mesaj okunamadı:', e.message);
        }
    });

    // ==============================
    // SUNUCU MESAJLARI
    // ==============================

    currentBot.on('message', (jsonMsg, position) => {
        try {
            if (!jsonMsg) return;

            const message = jsonMsg.toString().trim();

            if (!message) return;

            const messagePosition = String(position || '');

            if (messagePosition === 'game_info') return;

            console.log(`[Sunucu Mesajı] ${message}`);

            saveChatMessage('Sunucu', message);

        } catch (e) {
            console.log('Sunucu mesajı okunamadı:', e.message);
        }
    });

    // ==============================
    // OYUNCU GİRİŞ / ÇIKIŞ
    // ==============================

    currentBot.on('playerJoined', player => {
        if (!player || !player.username) return;

        const message =
            `${player.username} sunucuya katıldı.`;

        console.log(message);

        saveChatMessage('Sunucu', message);
    });

    currentBot.on('playerLeft', player => {
        if (!player || !player.username) return;

        const message =
            `${player.username} sunucudan ayrıldı.`;

        console.log(message);

        saveChatMessage('Sunucu', message);
    });

    // ==============================
    // HASAR TEPKİSİ
    // ==============================

    currentBot.on('entityHurt', entity => {
        if (entity === currentBot.entity && currentBot.entity) {
            const yaw = currentBot.entity.yaw;
            const knockbackStrength = 0.4;

            currentBot.entity.velocity.x +=
                -Math.sin(yaw) * knockbackStrength;

            currentBot.entity.velocity.z +=
                Math.cos(yaw) * knockbackStrength;

            currentBot.entity.velocity.y += 0.2;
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

        console.log('Spawn olundu.');

        setTimeout(waitForGround, 6000);
    });

    // ==============================
    // HATA
    // ==============================

    currentBot.on('error', err => {
        console.log('Bot hatası:', err.message);
    });

    // ==============================
    // BAĞLANTI KESİLDİ
    // ==============================

    currentBot.on('end', () => {
        if (botEnded) return;

        botEnded = true;
        botActive = false;
        connected = false;

        if (movementTimeout) {
            clearTimeout(movementTimeout);
        }

        stopAllMovement();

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
            host,
            port,
            closeTimeout: 8000
        },
        err => {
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

    const { message } = req.body || {};

    if (
        bot &&
        botActive &&
        typeof message === 'string' &&
        message.trim()
    ) {
        const sent = sendBotChat(message.trim());

        if (sent) {
            res.json({
                status: 'Başarılı'
            });
        } else {
            res.status(500).json({
                status: 'Gönderilemedi'
            });
        }
    } else {
        res.status(400).json({
            status: 'Hata'
        });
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
