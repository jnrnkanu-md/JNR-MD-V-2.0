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

/**
 * .vv2 : same as .vv, but the file is sent privately to the bot owner's own chat (with who it came from),
 * and nothing is shown in the group or chat where the command was typed. Nothing is uploaded anywhere else.
 */
async function viewonceToOwner(sock, chatId, message) {
    try {
        const top = unwrap(message.message) || {};
        const ctx = top.extendedTextMessage?.contextInfo || top.imageMessage?.contextInfo || top.videoMessage?.contextInfo;
        const q = unwrap(ctx?.quotedMessage) || {};
        const kind = q.imageMessage ? 'image' : q.videoMessage ? 'video' : q.audioMessage ? 'audio' : null;
        if (!kind) return sock.sendMessage(chatId, { text: '❌ Reply to a view-once photo, video or voice note with *.vv2*' }, { quoted: message });
        const media = q[kind + 'Message'];

        let buffer;
        try {
            const stream = await withTimeout(downloadContentFromMessage(media, kind), 60000);
            const chunks = []; for await (const c of stream) chunks.push(c);
            buffer = Buffer.concat(chunks);
        } catch (e) {
            console.error('[VV2] download failed:', e.message);
            return sock.sendMessage(chatId, { text: '❌ I could not open this one. WhatsApp only lets the phone that received a view-once open it, and it cannot be opened again after it has been viewed or has expired.' }, { quoted: message });
        }
        if (!buffer.length) return;

        const me = String(sock.user?.id || '').split(':')[0].split('@')[0] + '@s.whatsapp.net';
        const from = String(ctx?.participant || message.key.participant || message.key.remoteJid || '');
        const fromNum = from.split('@')[0].split(':')[0];
        const info = `*JNR-MD VIEW-ONCE*\n\n👤 From: @${fromNum}\n📝 Caption: ${media.caption || 'none'}\n💬 Chat: ${chatId.endsWith('@g.us') ? 'a group' : 'private'}`;
        if (kind === 'image') await sock.sendMessage(me, { image: buffer, caption: info, mentions: [from] });
        else if (kind === 'video') await sock.sendMessage(me, { video: buffer, caption: info, mentions: [from], mimetype: media.mimetype || 'video/mp4' });
        else { await sock.sendMessage(me, { audio: buffer, mimetype: media.mimetype || 'audio/ogg; codecs=opus', ptt: true }); await sock.sendMessage(me, { text: info, mentions: [from] }); }
        await sock.sendMessage(chatId, { react: { text: '✅', key: message.key } });
    } catch (e) {
        console.error('[VV2] error:', e);
    }
}

module.exports = viewonceCommand;
module.exports.toOwner = viewonceToOwner;
