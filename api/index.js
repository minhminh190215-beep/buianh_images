// Flow Gen V16 - Backend API with Key Authentication & Session Limit
// Using Vercel KV for session management

const API_KEY = "AIzaSyBtrm0o5ab1c-Ec8ZuLcGt3oJAA5VWt3pY";
const SANDBOX_URL = "https://aisandbox-pa.googleapis.com/v1";
const LABS_URL = "https://labs.google";
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Session timeout: 30 minutes
const SESSION_TIMEOUT = 30 * 60 * 1000;

// In-memory fallback if KV not available
let memoryStore = {};

// ============================================
// KV STORAGE (with fallback)
// ============================================
async function getKV() {
    try {
        const { kv } = await import('@vercel/kv');
        return kv;
    } catch (e) {
        console.log('[KV] Vercel KV not available, using memory store');
        return null;
    }
}

async function kvGet(key) {
    const kv = await getKV();
    if (kv) {
        return await kv.get(key);
    }
    return memoryStore[key] || null;
}

async function kvSet(key, value, options = {}) {
    const kv = await getKV();
    if (kv) {
        if (options.ex) {
            await kv.set(key, value, { ex: options.ex });
        } else {
            await kv.set(key, value);
        }
    } else {
        memoryStore[key] = value;
    }
}

async function kvDel(key) {
    const kv = await getKV();
    if (kv) {
        await kv.del(key);
    } else {
        delete memoryStore[key];
    }
}

// ============================================
// KEY & SESSION CONFIG
// ============================================
function getKeyConfig() {
    // Format: key1:maxUsers,key2:maxUsers
    // Example: VALID_KEYS = "admin:5,team1:3,nhanvien01:1"
    // Or simple: VALID_KEYS = "admin,team1,nhanvien01" (default 1 user each)
    const keysStr = process.env.VALID_KEYS || '';
    const defaultMax = parseInt(process.env.DEFAULT_MAX_USERS || '1');
    
    const config = {};
    keysStr.split(',').forEach(item => {
        const trimmed = item.trim();
        if (!trimmed) return;
        
        if (trimmed.includes(':')) {
            const [key, max] = trimmed.split(':');
            config[key.trim()] = parseInt(max) || defaultMax;
        } else {
            config[trimmed] = defaultMax;
        }
    });
    
    return config;
}

function isValidKey(key) {
    if (!key) return false;
    const config = getKeyConfig();
    
    // Dev mode: no keys set = allow all
    if (Object.keys(config).length === 0) {
        console.log('[auth] No VALID_KEYS set, allowing all (dev mode)');
        return true;
    }
    
    return key in config;
}

function getMaxUsers(key) {
    const config = getKeyConfig();
    return config[key] || 1;
}

// ============================================
// SESSION MANAGEMENT
// ============================================
function generateSessionId() {
    return 'sess_' + Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
}

async function getActiveSessions(accessKey) {
    const data = await kvGet(`sessions:${accessKey}`);
    if (!data) return [];
    
    // Filter expired sessions
    const now = Date.now();
    const active = data.filter(s => (now - s.lastActive) < SESSION_TIMEOUT);
    
    // Update if some expired
    if (active.length !== data.length) {
        await kvSet(`sessions:${accessKey}`, active, { ex: 3600 });
    }
    
    return active;
}

async function createSession(accessKey, userInfo = {}) {
    const sessionId = generateSessionId();
    const maxUsers = getMaxUsers(accessKey);
    let sessions = await getActiveSessions(accessKey);
    
    let kickedSession = null;
    
    // If at limit, kick oldest session
    if (sessions.length >= maxUsers) {
        // Sort by lastActive, oldest first
        sessions.sort((a, b) => a.lastActive - b.lastActive);
        kickedSession = sessions.shift(); // Remove oldest
        console.log(`[session] Kicked old session: ${kickedSession.sessionId} for key: ${accessKey}`);
    }
    
    // Add new session
    const newSession = {
        sessionId,
        lastActive: Date.now(),
        createdAt: Date.now(),
        userAgent: userInfo.userAgent || 'unknown',
        ip: userInfo.ip || 'unknown'
    };
    
    sessions.push(newSession);
    await kvSet(`sessions:${accessKey}`, sessions, { ex: 3600 });
    
    // Also store reverse lookup
    await kvSet(`session:${sessionId}`, { accessKey, ...newSession }, { ex: 3600 });
    
    return { sessionId, kicked: kickedSession };
}

async function validateSession(accessKey, sessionId) {
    if (!sessionId) return { valid: false, reason: 'No session' };
    
    const sessionData = await kvGet(`session:${sessionId}`);
    if (!sessionData) return { valid: false, reason: 'Session not found' };
    
    if (sessionData.accessKey !== accessKey) {
        return { valid: false, reason: 'Key mismatch' };
    }
    
    const now = Date.now();
    if ((now - sessionData.lastActive) > SESSION_TIMEOUT) {
        return { valid: false, reason: 'Session expired' };
    }
    
    // Update lastActive
    sessionData.lastActive = now;
    await kvSet(`session:${sessionId}`, sessionData, { ex: 3600 });
    
    // Also update in sessions list
    const sessions = await kvGet(`sessions:${accessKey}`) || [];
    const idx = sessions.findIndex(s => s.sessionId === sessionId);
    if (idx >= 0) {
        sessions[idx].lastActive = now;
        await kvSet(`sessions:${accessKey}`, sessions, { ex: 3600 });
    }
    
    return { valid: true };
}

async function destroySession(sessionId) {
    const sessionData = await kvGet(`session:${sessionId}`);
    if (sessionData) {
        const { accessKey } = sessionData;
        
        // Remove from sessions list
        let sessions = await kvGet(`sessions:${accessKey}`) || [];
        sessions = sessions.filter(s => s.sessionId !== sessionId);
        await kvSet(`sessions:${accessKey}`, sessions, { ex: 3600 });
        
        // Remove session data
        await kvDel(`session:${sessionId}`);
    }
}

// ============================================
// HELPER FUNCTIONS
// ============================================
async function parseBody(req) {
    return new Promise((resolve) => {
        let data = '';
        req.on('data', chunk => data += chunk);
        req.on('end', () => {
            try { resolve(JSON.parse(data)); }
            catch { resolve({}); }
        });
    });
}

function setCors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Access-Key, X-Session-Id');
}

function getClientInfo(req) {
    return {
        userAgent: req.headers['user-agent'] || 'unknown',
        ip: req.headers['x-forwarded-for']?.split(',')[0] || req.socket?.remoteAddress || 'unknown'
    };
}

// ============================================
// ENDPOINT: Login (Verify Key & Create Session)
// ============================================
async function handleLogin(req, res, body) {
    const { accessKey } = body;
    
    if (!accessKey) {
        return res.status(400).json({ success: false, error: 'Key is required' });
    }
    
    if (!isValidKey(accessKey)) {
        console.log(`[login] Invalid key: ${accessKey}`);
        return res.status(401).json({ success: false, error: 'Invalid key' });
    }
    
    const userInfo = getClientInfo(req);
    const { sessionId, kicked } = await createSession(accessKey, userInfo);
    
    const maxUsers = getMaxUsers(accessKey);
    const sessions = await getActiveSessions(accessKey);
    
    console.log(`[login] Key: ${accessKey.substring(0, 8)}... Session: ${sessionId} Active: ${sessions.length}/${maxUsers}`);
    
    res.status(200).json({
        success: true,
        sessionId,
        maxUsers,
        activeUsers: sessions.length,
        kicked: kicked ? true : false,
        message: kicked ? 'Đã kick session cũ do vượt giới hạn' : 'Login successful'
    });
}

// ============================================
// ENDPOINT: Check Session Status
// ============================================
async function handleCheckSession(req, res, body) {
    const { accessKey, sessionId } = body;
    
    if (!accessKey || !sessionId) {
        return res.status(400).json({ valid: false, error: 'Missing params' });
    }
    
    const result = await validateSession(accessKey, sessionId);
    
    if (result.valid) {
        const sessions = await getActiveSessions(accessKey);
        const maxUsers = getMaxUsers(accessKey);
        res.status(200).json({ 
            valid: true, 
            activeUsers: sessions.length,
            maxUsers 
        });
    } else {
        res.status(401).json({ valid: false, reason: result.reason });
    }
}

// ============================================
// ENDPOINT: Logout
// ============================================
async function handleLogout(req, res, body) {
    const { sessionId } = body;
    
    if (sessionId) {
        await destroySession(sessionId);
        console.log(`[logout] Session destroyed: ${sessionId}`);
    }
    
    res.status(200).json({ success: true });
}

// ============================================
// ENDPOINT: Get Key Stats (for admin)
// ============================================
async function handleKeyStats(req, res, body) {
    const { adminKey } = body;
    
    // Simple admin check - admin key from env
    const realAdminKey = process.env.ADMIN_KEY;
    if (!realAdminKey || adminKey !== realAdminKey) {
        return res.status(403).json({ error: 'Admin access required' });
    }
    
    const config = getKeyConfig();
    const stats = [];
    
    for (const key of Object.keys(config)) {
        const sessions = await getActiveSessions(key);
        stats.push({
            key: key,
            maxUsers: config[key],
            activeUsers: sessions.length,
            sessions: sessions.map(s => ({
                id: s.sessionId.substring(0, 15) + '...',
                lastActive: new Date(s.lastActive).toLocaleString('vi-VN'),
                ip: s.ip
            }))
        });
    }
    
    res.status(200).json({ stats });
}

// ============================================
// ENDPOINT: Upload Reference Image
// ============================================
async function handleUploadImage(req, res, body) {
    const { bearerToken, payload } = body;
    
    if (!bearerToken || !payload) {
        return res.status(400).json({ error: 'bearerToken and payload are required' });
    }

    try {
        console.log('[uploadImage] Starting...');
        const url = `${SANDBOX_URL}:uploadUserImage?key=${API_KEY}`;
        
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${bearerToken}`,
                'Content-Type': 'text/plain;charset=UTF-8',
                'Referer': `${LABS_URL}/`,
                'User-Agent': USER_AGENT,
            },
            body: JSON.stringify(payload)
        });

        const text = await response.text();
        let data;
        try { data = JSON.parse(text); } 
        catch { throw new Error(`Invalid JSON: ${text.substring(0, 100)}`); }

        if (!response.ok) {
            throw new Error(data?.error?.message || `Upload failed: ${response.status}`);
        }

        const mediaId = data?.mediaGenerationId?.mediaGenerationId || data?.name || data?.imageId;
        console.log('[uploadImage] MediaId:', mediaId);

        res.status(200).json({ success: !!mediaId, mediaId, raw: data });

    } catch (error) {
        console.error('[uploadImage] Error:', error.message);
        res.status(500).json({ error: error.message });
    }
}

// ============================================
// ENDPOINT: Batch Generate Images
// ============================================
async function handleGenerateImages(req, res, body) {
    const { bearerToken, projectId, payload } = body;

    if (!bearerToken || !projectId || !payload) {
        return res.status(400).json({ error: 'bearerToken, projectId and payload are required' });
    }

    try {
        console.log('[generate] Starting...');
        const url = `${SANDBOX_URL}/projects/${projectId}/flowMedia:batchGenerateImages`;

        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${bearerToken}`,
                'Content-Type': 'text/plain;charset=UTF-8',
                'Referer': `${LABS_URL}/`,
                'User-Agent': USER_AGENT,
                'x-browser-channel': 'stable',
                'x-browser-year': '2025',
            },
            body: JSON.stringify(payload)
        });

        const data = await response.json();
        
        if (!response.ok) {
            throw new Error(data?.error?.message || `Generate failed: ${response.status}`);
        }

        res.status(200).json(data);

    } catch (error) {
        console.error('[generate] Error:', error.message);
        res.status(500).json({ error: error.message });
    }
}

// ============================================
// MAIN HANDLER
// ============================================
module.exports = async function handler(req, res) {
    setCors(res);

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    const path = req.url.split('?')[0];
    console.log(`[${new Date().toISOString()}] ${req.method} ${path}`);

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const body = await parseBody(req);
    const accessKey = req.headers['x-access-key'] || body.accessKey;
    const sessionId = req.headers['x-session-id'] || body.sessionId;

    try {
        // Public endpoints (no session required)
        if (path === '/api/proxy/login') {
            return await handleLogin(req, res, body);
        }
        if (path === '/api/proxy/logout') {
            return await handleLogout(req, res, body);
        }
        if (path === '/api/proxy/key-stats') {
            return await handleKeyStats(req, res, body);
        }
        
        // Protected endpoints - require valid session
        if (!accessKey || !sessionId) {
            return res.status(401).json({ error: 'Missing credentials' });
        }
        
        // Validate session
        const sessionCheck = await validateSession(accessKey, sessionId);
        if (!sessionCheck.valid) {
            console.log(`[auth] Invalid session: ${sessionCheck.reason}`);
            return res.status(401).json({ 
                error: 'Session invalid', 
                reason: sessionCheck.reason,
                needLogin: true 
            });
        }
        
        if (path === '/api/proxy/check-session') {
            return await handleCheckSession(req, res, body);
        }
        if (path === '/api/proxy/uploadUserImage') {
            return await handleUploadImage(req, res, body);
        }
        if (path === '/api/proxy/batchGenerateImages') {
            return await handleGenerateImages(req, res, body);
        }

        return res.status(404).json({ error: `Unknown endpoint: ${path}` });

    } catch (error) {
        console.error('[handler] Error:', error);
        return res.status(500).json({ error: error.message });
    }
};
