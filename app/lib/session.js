// Сессия без хранилища: cookie = base64url(JSON {u, iat, exp}) + "." + HMAC.
// Ключ подписи включает пароль, поэтому смена пароля завершает все сессии.
// «Выйти» записывает notBefore в файл: все токены, выданные раньше, перестают действовать.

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
	try {
		notBefore = JSON.parse(fs.readFileSync(revokeFile, 'utf8')).notBefore || 0;
	} catch (e) {}

	const issue = () => {
		const now = Date.now();
		const payload = Buffer.from(JSON.stringify({ u: user, iat: now, exp: now + MAX_AGE_S * 1000 })).toString('base64url');
		return payload + '.' + sign(payload);
	};

	const verify = (token) => {
		const parts = String(token || '').split('.');
		if (parts.length !== 2 || !safeEqual(parts[1], sign(parts[0]))) return false;
		try {
			const data = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
			return data.u === user && data.exp > Date.now() && data.iat >= notBefore;
		} catch (e) {
			return false;
		}
	};

	const cookieAttrs = `Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

	return {
		// & без короткого замыкания: время ответа не зависит от того, совпал ли логин
		checkCredentials: (u, p) => (safeEqual(u, user) & safeEqual(p, password)) === 1,
		fromRequest: (req) => {
			const m = cookieRe.exec(req.headers.cookie || '');
			return m ? verify(m[1]) : false;
		},
		setCookie: (res) => res.append('Set-Cookie', `${cookieName}=${issue()}; Max-Age=${MAX_AGE_S}; ${cookieAttrs}`),
		clearCookie: (res) => res.append('Set-Cookie', `${cookieName}=; Max-Age=0; ${cookieAttrs}`),
		revokeAll: () => {
			notBefore = Date.now();
			fs.writeFileSync(revokeFile + '.tmp', JSON.stringify({ notBefore }));
			fs.renameSync(revokeFile + '.tmp', revokeFile);
		},
	};
};

module.exports = { createSessions };
