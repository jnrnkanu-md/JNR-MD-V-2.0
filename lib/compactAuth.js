/**
 * Compact auth state: keeps the WhatsApp login (creds + all keys) in ONE file instead of thousands.
 *
 * Why: the default Baileys store writes one file per key. After a restart the bot receives a backlog of
 * statuses and messages and creates thousands of small files within seconds. Katabump treats that as abuse
 * ("High file creation rate ... Container forced to stop"). This writes a single file, at most every few seconds.
 *
 * The old session/ files are read once (migration) and left untouched as a backup.
 */
const fs = require('fs');
const path = require('path');
const { initAuthCreds, BufferJSON, proto } = require('@whiskeysockets/baileys');

const fix = (s) => String(s).replace(/\//g, '__').replace(/:/g, '-');   // same naming as the default store
const FLUSH_MS = 4000;

function migrate(folder) {
    const db = { creds: null, keys: {} };
    let files = [];
    try { files = fs.readdirSync(folder); } catch { return db; }
    for (const f of files) {
        if (!f.endsWith('.json') || f === 'compact-auth.json' || f === 'compact-auth.json.tmp') continue;
        try {
            const data = JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8'), BufferJSON.reviver);
            if (f === 'creds.json') db.creds = data; else db.keys[f.slice(0, -5)] = data;
        } catch { /* skip an unreadable key file */ }
    }
    return db;
}

module.exports = async function useCompactAuthState(folder) {
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'compact-auth.json');

    let db = null;
    try { db = JSON.parse(fs.readFileSync(file, 'utf8'), BufferJSON.reviver); } catch { /* first run or damaged */ }
    if (!db || !db.creds) {
        db = migrate(folder);
        if (db.creds) console.log(`🗂️  Session moved into one file (${Object.keys(db.keys).length} keys). The old files were kept as a backup.`);
    }
    if (!db.creds) db.creds = initAuthCreds();
    if (!db.keys) db.keys = {};

    let timer = null, dirty = false;
    const flush = () => {
        timer = null;
        if (!dirty) return;
        dirty = false;
        try {
            const tmp = file + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(db, BufferJSON.replacer));
            fs.renameSync(tmp, file);
        } catch (e) { dirty = true; console.error('Could not save the session:', e.message); }
    };
    const touch = () => { dirty = true; if (!timer) { timer = setTimeout(flush, FLUSH_MS); timer.unref?.(); } };
    for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { flush(); process.exit(0); });
    process.on('exit', flush);

    return {
        state: {
            creds: db.creds,
            keys: {
                get: async (type, ids) => {
                    const out = {};
                    for (const id of ids) {
                        let v = db.keys[fix(`${type}-${id}`)];
                        if (type === 'app-state-sync-key' && v) v = proto.Message.AppStateSyncKeyData.fromObject(v);
                        out[id] = v;
                    }
                    return out;
                },
                set: async (data) => {
                    for (const type in data) for (const id in data[type]) {
                        const v = data[type][id], k = fix(`${type}-${id}`);
                        if (v) db.keys[k] = v; else delete db.keys[k];
                    }
                    touch();
                }
            }
        },
        saveCreds: async () => { touch(); }
    };
};
