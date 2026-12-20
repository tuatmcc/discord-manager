import { describe, expect, it } from 'vitest';
import { readCookie, sessionCookie, signSession, verifySession, type SessionPayload } from './session';

const secret = 'test-secret';

describe('セッション Cookie', () => {
	it('署名した内容を読み戻せる', async () => {
		const payload = {
			userId: 'u1',
			name: 'okazu',
			username: 'okazu',
			avatar: null,
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60_000,
		};
		const token = await signSession(secret, payload);
		expect(await verifySession(secret, token)).toMatchObject({ userId: 'u1', name: 'okazu' });
	});

	it('改竄されたら null', async () => {
		const token = await signSession(secret, {
			userId: 'u1',
			name: 'okazu',
			username: 'okazu',
			avatar: null,
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60_000,
		});
		const [body, signature] = token.split('.');
		expect(await verifySession(secret, `${body}.${signature?.slice(0, -2)}xx`)).toBeNull();
		expect(await verifySession(secret, `${body}x.${signature}`)).toBeNull();
		expect(await verifySession(secret, 'broken')).toBeNull();
	});

	it('別の鍵では通らない', async () => {
		const token = await signSession(secret, {
			userId: 'u1',
			name: 'okazu',
			username: 'okazu',
			avatar: null,
			inGuild: true,
			canManage: true,
			exp: Date.now() + 60_000,
		});
		expect(await verifySession('other-secret', token)).toBeNull();
	});

	it('期限切れは通らない', async () => {
		const token = await signSession(secret, {
			userId: 'u1',
			name: 'okazu',
			username: 'okazu',
			avatar: null,
			inGuild: true,
			canManage: true,
			exp: 1_000,
		});
		expect(await verifySession(secret, token, 2_000)).toBeNull();
	});

	it('canManage が真偽値でなければ通さない', async () => {
		const sign = (canManage: unknown) =>
			signSession(secret, {
				userId: 'u1',
				name: 'okazu',
				username: 'okazu',
				avatar: null,
				inGuild: true,
				canManage,
				exp: Date.now() + 60_000,
			} as unknown as SessionPayload);

		expect(await verifySession(secret, await sign(true))).toMatchObject({ canManage: true });
		expect(await verifySession(secret, await sign('yes'))).toBeNull();
		expect(await verifySession(secret, await sign(1))).toBeNull();
		expect(await verifySession(secret, await sign(undefined))).toBeNull();
	});

	it('必須フィールドが無い旧形式のトークンは通さない', async () => {
		const legacy = await signSession(secret, {
			userId: 'u1',
			name: 'okazu',
			canManage: true,
			exp: Date.now() + 60_000,
		} as unknown as SessionPayload);
		expect(await verifySession(secret, legacy)).toBeNull();
	});

	it('Cookie ヘッダを読み書きできる', () => {
		const cookie = sessionCookie('a', 'b', { maxAge: 60 });
		expect(cookie).toContain('a=b');
		expect(cookie).toContain('HttpOnly');
		expect(cookie).toContain('SameSite=Lax');
		expect(readCookie('x=1; a=b; y=2', 'a')).toBe('b');
		expect(readCookie(null, 'a')).toBeNull();
	});
});
