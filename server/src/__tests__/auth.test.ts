import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuthResponse, MeResponse, StatusResponse } from '@cartostracker/shared';
import { auth, createTestApp, joinHousehold, setupHousehold, type TestContext } from './helpers';

let ctx: TestContext;
beforeEach(async () => {
  ctx = await createTestApp();
});
afterEach(async () => {
  await ctx.cleanup();
});

describe('household setup and status', () => {
  it('reports unconfigured before setup and configured afterwards', async () => {
    const before = await ctx.app.inject({ method: 'GET', url: '/api/status' });
    expect(before.statusCode).toBe(200);
    const statusBefore = before.json<StatusResponse>();
    expect(statusBefore.configured).toBe(false);
    expect(statusBefore.appName).toBe('Cartostracker');

    await setupHousehold(ctx.app, 'Ana', '1234');

    const after = await ctx.app.inject({ method: 'GET', url: '/api/status' });
    expect(after.json<StatusResponse>().configured).toBe(true);
  });

  it('creates the first member and a session, and refuses a second setup', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/setup', payload: { name: '  Ana  ', pin: '1234' } });
    expect(res.statusCode).toBe(200);
    const body = res.json<AuthResponse>();
    expect(body.token).toBeTruthy();
    expect(body.member.name).toBe('Ana');

    const me = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: auth(body.token) });
    expect(me.statusCode).toBe(200);
    expect(me.json<MeResponse>().member.id).toBe(body.member.id);

    const second = await ctx.app.inject({ method: 'POST', url: '/api/setup', payload: { name: 'Luis', pin: '9999' } });
    expect(second.statusCode).toBe(409);
    expect(second.json<{ code: string }>().code).toBe('ya_configurado');
  });

  it('rejects invalid setup payloads', async () => {
    const shortPin = await ctx.app.inject({ method: 'POST', url: '/api/setup', payload: { name: 'Ana', pin: '12' } });
    expect(shortPin.statusCode).toBe(400);
    expect(shortPin.json<{ code: string }>().code).toBe('validacion');

    const emptyName = await ctx.app.inject({ method: 'POST', url: '/api/setup', payload: { name: '   ', pin: '1234' } });
    expect(emptyName.statusCode).toBe(400);

    const status = await ctx.app.inject({ method: 'GET', url: '/api/status' });
    expect(status.json<StatusResponse>().configured).toBe(false);
  });
});

describe('joining a household', () => {
  it('creates a member for a new name and reuses the existing member for a known name', async () => {
    const ana = await setupHousehold(ctx.app, 'Ana', '1234');
    const luis = await joinHousehold(ctx.app, 'Luis', '1234');
    expect(luis.member.id).not.toBe(ana.member.id);
    expect(luis.member.name).toBe('Luis');

    const anaAgain = await joinHousehold(ctx.app, '  ANA ', '1234');
    expect(anaAgain.member.id).toBe(ana.member.id);
    expect(anaAgain.token).not.toBe(ana.token);
  });

  it('rejects a wrong PIN without creating a member', async () => {
    await setupHousehold(ctx.app, 'Ana', '1234');
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/join', payload: { name: 'Luis', pin: '0000' } });
    expect(res.statusCode).toBe(401);
    expect(res.json<{ code: string }>().code).toBe('pin_incorrecto');

    const ok = await joinHousehold(ctx.app, 'Luis', '1234');
    const syncRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/sync',
      headers: auth(ok.token),
      payload: { cursor: 0, deviceId: 'device-test-0001', changes: {} },
    });
    const names = syncRes.json<{ changes: { members: { name: string }[] } }>().changes.members.map((m) => m.name);
    expect(names).toEqual(['Ana', 'Luis']);
  });

  it('cannot join before the household exists', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/join', payload: { name: 'Ana', pin: '1234' } });
    expect(res.statusCode).toBe(409);
    expect(res.json<{ code: string }>().code).toBe('no_configurado');
  });

  it('blocks after repeated wrong PIN attempts', async () => {
    await setupHousehold(ctx.app, 'Ana', '1234');
    for (let i = 0; i < 8; i++) {
      const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/join', payload: { name: 'Luis', pin: '0000' } });
      expect(res.statusCode).toBe(401);
    }
    const blocked = await ctx.app.inject({ method: 'POST', url: '/api/auth/join', payload: { name: 'Luis', pin: '1234' } });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json<{ code: string }>().code).toBe('demasiados_intentos');
  });
});

describe('sessions and PIN changes', () => {
  it('logout revokes only the token used', async () => {
    const ana = await setupHousehold(ctx.app, 'Ana', '1234');
    const second = await joinHousehold(ctx.app, 'Ana', '1234');

    const logout = await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', headers: auth(ana.token) });
    expect(logout.statusCode).toBe(200);

    const revoked = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: auth(ana.token) });
    expect(revoked.statusCode).toBe(401);

    const stillValid = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: auth(second.token) });
    expect(stillValid.statusCode).toBe(200);
  });

  it('requires authentication on protected endpoints', async () => {
    const cases = [
      { method: 'POST' as const, url: '/api/sync', payload: { cursor: 0, deviceId: 'device-test-0001', changes: {} } },
      { method: 'GET' as const, url: '/api/me' },
      { method: 'POST' as const, url: '/api/auth/logout' },
      { method: 'PUT' as const, url: '/api/household/pin', payload: { currentPin: '1234', newPin: '5678' } },
    ];
    for (const c of cases) {
      const res = await ctx.app.inject(c);
      expect(res.statusCode, `${c.method} ${c.url}`).toBe(401);
    }
    const bogus = await ctx.app.inject({ method: 'GET', url: '/api/me', headers: auth('not-a-real-token') });
    expect(bogus.statusCode).toBe(401);
  });

  it('changes the household PIN only with the current PIN', async () => {
    const ana = await setupHousehold(ctx.app, 'Ana', '1234');

    const wrong = await ctx.app.inject({
      method: 'PUT',
      url: '/api/household/pin',
      headers: auth(ana.token),
      payload: { currentPin: '0000', newPin: '5678' },
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json<{ code: string }>().code).toBe('pin_incorrecto');

    const ok = await ctx.app.inject({
      method: 'PUT',
      url: '/api/household/pin',
      headers: auth(ana.token),
      payload: { currentPin: '1234', newPin: '5678' },
    });
    expect(ok.statusCode).toBe(200);

    const oldPin = await ctx.app.inject({ method: 'POST', url: '/api/auth/join', payload: { name: 'Luis', pin: '1234' } });
    expect(oldPin.statusCode).toBe(401);

    const newPin = await ctx.app.inject({ method: 'POST', url: '/api/auth/join', payload: { name: 'Luis', pin: '5678' } });
    expect(newPin.statusCode).toBe(200);
  });
});
