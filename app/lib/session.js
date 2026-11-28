// Сессия без хранилища: cookie = base64url(JSON {u, iat, exp}) + "." + HMAC.
// Ключ подписи включает пароль, поэтому смена пароля завершает все сессии.
// В файле два способа отзыва: notBefore («выйти везде») отклоняет все токены, выданные раньше;
// revoked («выйти») — подписи отдельных токенов до их истечения, потом запись уже не нужна.

const crypto = require('crypto');
const fs = require('fs');

const MAX_AGE_S = 30 * 24 * 3600;

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(sha256(a), sha256(b));

const createSessions = ({ user, password, secret, secure = true, revokeFile }) => {
	const key = crypto.createHmac('sha256', secret).update(password).digest();
	const sign = (payload) => crypto.createHmac('sha256', key).update(payload).digest('base64url');
	// __Host- запрещает поддоменам перезаписать cookie, но требует Secure — без HTTPS (локально) имя обычное
	const cookieName = secure ? '__Host-plazma_session' : 'plazma_session';
	const cookieRe = new RegExp(`(?:^|;\\s*)${cookieName}=([^;]+)`);

	let notBefore = 0;
	let revoked = new Map();
	try {
		const saved = JSON.parse(fs.readFileSync(revokeFile, 'utf8'));
		notBefore = saved.notBefore || 0;
		revoked = new Map(Object.entries(saved.revoked || {}));
	} catch (e) {}

	const save = () => {
		const now = Date.now();
		for (const [sig, exp] of revoked) if (!(exp > now)) revoked.delete(sig);
		fs.writeFileSync(revokeFile + '.tmp', JSON.stringify({ notBefore, revoked: Object.fromEntries(revoked) }));
		fs.renameSync(revokeFile + '.tmp', revokeFile);
	};

	const issue = () => {
		const now = Date.now();
		const payload = Buffer.from(JSON.stringify({ u: user, iat: now, exp: now + MAX_AGE_S * 1000 })).toString('base64url');
		return payload + '.' + sign(payload);
	};

	// данные действительного токена или null
	const verify = (token) => {
		const parts = String(token || '').split('.');
		if (parts.length !== 2 || !safeEqual(parts[1], sign(parts[0])) || revoked.has(parts[1])) return null;
		try {
			const data = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
			return data.u === user && data.exp > Date.now() && data.iat >= notBefore ? { sig: parts[1], exp: data.exp } : null;
		} catch (e) {
			return null;
		}
	};
	const fromCookie = (req) => {
		const m = cookieRe.exec(req.headers.cookie || '');
		return m ? verify(m[1]) : null;
	};

	const cookieAttrs = `Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

	return {
		// & без короткого замыкания: время ответа не зависит от того, совпал ли логин
		checkCredentials: (u, p) => (safeEqual(u, user) & safeEqual(p, password)) === 1,
		fromRequest: (req) => fromCookie(req) !== null,
		setCookie: (res) => res.append('Set-Cookie', `${cookieName}=${issue()}; Max-Age=${MAX_AGE_S}; ${cookieAttrs}`),
		clearCookie: (res) => res.append('Set-Cookie', `${cookieName}=; Max-Age=0; ${cookieAttrs}`),
		revoke: (req) => {
			const session = fromCookie(req);
			if (!session) return;
			revoked.set(session.sig, session.exp);
			save();
		},
		revokeAll: () => {
			notBefore = Date.now();
			save();
		},
	};
};

module.exports = { createSessions };
