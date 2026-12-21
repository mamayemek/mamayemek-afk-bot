
const express = require('express');
const app = express();

app.use((req, res, next) => {
    res.setHeader(
        'Access-Control-Allow-Origin',
        'https://mcafkbot.netlify.app'
    );

    res.setHeader(
        'Access-Control-Allow-Methods',
        'GET, POST, OPTIONS'
    );

    res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type'
    );

    if (req.method === 'OPTIONS') {
        return res.sendStatus(204);
    }

    next();
});

app.use(express.json());

function keep_alive() {
    const port = process.env.PORT || 5000;

    app.listen(port, '0.0.0.0', () => {
        console.log('MCBot API aktif: ' + port);
    });
}

module.exports = { keep_alive, app };
