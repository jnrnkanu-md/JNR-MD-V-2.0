const { downloadContentFromMessage } = require('@whiskeysockets/baileys');

/**
 * .vv : reply to a view-once photo, video or voice note and the bot sends it to you as a normal file.
 * Works with every view-once wrapper WhatsApp uses (viewOnceMessage, V2, V2 extension).
 */

function unwrap(m) {
    for (let i = 0; i < 5 && m; i++) {
        const inner = m.viewOnceMessageV2?.message || m.viewOnceMessageV2Extension?.message || m.viewOnceMessage?.message ||
                      m.ephemeralMessage?.message || m.documentWithCaptionMessage?.message;
        if (!inner) break;
        m = inner;
    }
    return m;
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

async function viewonceCommand(sock, chatId, message) {
    const reply = (text) => sock.sendMessage(chatId, { text }, { quoted: message });
    try {
        const top = unwrap(message.message) || {};
        const ctx = top.extendedTextMessage?.contextInfo || top.imageMessage?.contextInfo || top.videoMessage?.contextInfo;
        const quotedRaw = ctx?.quotedMessage;
        if (!quotedRaw) return reply('❌ Reply to a view-once photo, video or voice note with *.vv*');

        const q = unwrap(quotedRaw) || {};
        const kind = q.imageMessage ? 'image' : q.videoMessage ? 'video' : q.audioMessage ? 'audio' : null;
        if (!kind) return reply('❌ That message is not a photo, video or voice note. Reply to a view-once one.');
        const media = q[kind + 'Message'];

        let buffer;
        try {
            const stream = await withTimeout(downloadContentFromMessage(media, kind), 60000);
            const chunks = [];
            for await (const c of stream) chunks.push(c);
            buffer = Buffer.concat(chunks);
        } catch (e) {
            console.error('[VV] download failed:', e.message);
            return reply('❌ I could not open this one. WhatsApp only lets the phone that received a view-once open it, and it cannot be opened again after it has been viewed or has expired. Ask the person to resend it, and reply with *.vv* before you open it.');
        }
        if (!buffer.length) return reply('❌ The file came back empty. Ask the person to resend it.');

        const caption = media.caption || '';
        if (kind === 'image') await sock.sendMessage(chatId, { image: buffer, caption }, { quoted: message });
        else if (kind === 'video') await sock.sendMessage(chatId, { video: buffer, caption, mimetype: media.mimetype || 'video/mp4' }, { quoted: message });
        else await sock.sendMessage(chatId, { audio: buffer, mimetype: media.mimetype || 'audio/ogg; codecs=opus', ptt: true }, { quoted: message });
    } catch (e) {
        console.error('[VV] error:', e);
        await reply('❌ Could not process that view-once message.');
    }
}

module.exports = viewonceCommand;
