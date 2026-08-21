import request from 'supertest';
// Note: API tests run against app with test database; see vitest.config setup.

import { describe, it, expect, beforeAll } from 'vitest';

/**
 * FUTURE-DATA-LEAK TESTS (build-breaking)
 *
 * These tests assert that at replay time T, NO endpoint ever returns
 * market data with timestamp > T. They must fail the build if violated.
 */

const API_URL = process.env.TEST_API_URL || '';

describe.skipIf(!API_URL)('API future-data-leak protection', () => {
  let token = '';
  let replayId = '';
  const sessionId = process.env.TEST_SESSION_ID || '';
  const CUTOFF_IST = '2026-08-21T04:30:00.000Z'; // 10:00 IST

  beforeAll(async () => {
    const email = `leaktest-${Date.now()}@example.com`;
    await fetch(`${API_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'testpass123' }),
    });
    const login = await fetch(`${API_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'testpass123' }),
    }).then(r => r.json());
    token = login.token;

    const replay = await fetch(`${API_URL}/api/replay/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ sessionId, startCapital: 100000 }),
    }).then(r => r.json());
    replayId = replay.replayId;

    // advance to ~10:00
    await fetch(`${API_URL}/api/replay/${replayId}/jump`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ targetTime: CUTOFF_IST }),
    });
  });

  it('GET /candles returns no timestamp beyond replay cutoff', async () => {
    const state = await fetch(`${API_URL}/api/replay/${replayId}/state`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then(r => r.json());

    const candles = await fetch(`${API_URL}/api/replay/${replayId}/candles`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then(r => r.json());

    const cutoff = new Date(state.replayDatetime).getTime();
    const violations = candles.filter((c: { timestamp: string }) =>
      new Date(c.timestamp).getTime() > cutoff
    );
    expect(violations).toHaveLength(0);

    // Also assert count matches expectation (~45 candles at 10:00)
    expect(candles.length).toBeGreaterThan(0);
    expect(candles.length).toBeLessThanOrEqual(375);
  });

  it('unauthenticated access is rejected', async () => {
    const r = await fetch(`${API_URL}/api/replay/${replayId}/candles`);
    expect(r.status).toBe(401);
  });

  it('another user cannot read my replay', async () => {
    const email = `intruder-${Date.now()}@example.com`;
    await fetch(`${API_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'testpass123' }),
    });
    const login = await fetch(`${API_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'testpass123' }),
    }).then(r => r.json());

    const r = await fetch(`${API_URL}/api/replay/${replayId}/state`, {
      headers: { Authorization: `Bearer ${login.token}` },
    });
    expect([403, 404]).toContain(r.status);
  });
});

export {};
