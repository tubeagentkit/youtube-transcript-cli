import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';

import { run } from '../src/cli.mjs';

let server;
let base;
const seen = [];

before(async () => {
    server = createServer((req, res) => {
        const url = new URL(req.url, 'http://x');
        seen.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), auth: req.headers.authorization });
        const send = (status, body) => {
            res.writeHead(status, { 'content-type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        if (req.headers.authorization !== 'Bearer sk_live_good') return send(401, { success: false, code: 'INVALID_API_KEY', message: 'Bad key' });
        if (url.pathname === '/credits') return send(200, { success: true, data: { plan_credits_left: 90, topup_credits_left: 10, plan: 'free', rate_limit_per_minute: 60 } });
        if (url.pathname === '/transcript') {
            const data = { video_id: 'abc', title: 'T', transcript: 'hello world', cached: false };
            if (url.searchParams.get('timestamps') === 'true') data.segments = [{ start: 3.96, duration: 2, text: 'hello' }, { start: 3725, duration: 2, text: 'late' }];
            return send(200, { success: true, data });
        }
        if (url.pathname === '/search') return send(200, { success: true, data: { video_results: [{ videoId: 'v1', title: 'Video one' }], channel_results: [] } });
        // Three pages of two videos; '@fails' has a second page that fails.
        if (url.searchParams.get('channel') === '@long' || url.searchParams.get('list') === 'PLlong' || /^\d$/.test(url.searchParams.get('continuation') ?? '')) {
            const page = Number(url.searchParams.get('continuation') ?? 1);
            return send(200, { success: true, data: { title: `Page ${page}`, videos: [{ id: `v${page}a`, title: 'A' }, { id: `v${page}b`, title: 'B' }], has_more: page < 3, ...(page < 3 ? { continuation_token: String(page + 1) } : {}) } });
        }
        if (url.searchParams.get('continuation') === 'boom') return send(402, { success: false, code: 'PAYMENT_REQUIRED', message: 'No credits left' });
        if (url.searchParams.get('channel') === '@fails') return send(200, { success: true, data: { videos: [{ id: 'f1', title: 'F' }], has_more: true, continuation_token: 'boom' } });
        if (url.pathname === '/channel/videos') return send(200, { success: true, data: { videos: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], has_more: false } });
        if (url.pathname === '/playlist' && url.searchParams.get('list') === 'PLempty') return send(200, { success: true, data: { playlist_id: 'PLempty', title: '', videos: [], has_more: false } });
        if (url.pathname === '/playlist') return send(200,{ success: true, data: { playlist_id: 'PL1', title: 'My list', videos: [{ position: 1, id: 'p1', title: 'First' }, { position: 2, id: 'p2', title: 'Second' }], has_more: false } });
        send(404, { success: false, code: 'NOT_FOUND', message: 'nope' });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function exec(argv, { key = 'sk_live_good', stdin = '' } = {}) {
    const dir = await mkdtemp(join(tmpdir(), 'gyt-test-'));
    const out = [];
    const err = [];
    const env = { GYT_API_BASE: base, GYT_CONFIG_DIR: dir, ...(key ? { GYT_API_KEY: key } : {}) };
    const input = Readable.from([stdin]);
    input.isTTY = false;
    const code = await run(argv, { env, stdin: input, stdout: { write: (t) => out.push(t) }, stderr: { write: (t) => err.push(t) } });
    return { code, out: out.join(''), err: err.join(''), dir };
}

test('help prints usage and exits 0', async () => {
    const r = await exec(['help']);
    assert.equal(r.code, 0);
    assert.match(r.out, /gyt transcript/);
});

test('unknown command exits 2', async () => {
    assert.equal((await exec(['nope'])).code, 2);
});

test('transcript prints the text and sends the bearer key', async () => {
    seen.length = 0;
    const r = await exec(['transcript', 'dQw4w9WgXcQ']);
    assert.equal(r.code, 0);
    assert.equal(r.out, 'hello world\n');
    assert.equal(seen[0].auth, 'Bearer sk_live_good');
});

test('--timestamps prints m:ss and h:mm:ss lines', async () => {
    const r = await exec(['transcript', 'abc', '--timestamps']);
    assert.equal(r.out, '[0:03] hello\n[1:02:05] late\n');
});

test('--json prints the response data', async () => {
    const r = await exec(['transcript', 'abc', '--json']);
    assert.equal(JSON.parse(r.out).transcript, 'hello world');
});

test('search prints id and title', async () => {
    const r = await exec(['search', 'cats', 'and', 'dogs']);
    assert.equal(r.out, 'v1\tVideo one\n');
    assert.equal(seen.at(-1).query.q, 'cats and dogs');
});

test('search rejects a bad --limit without calling the API', async () => {
    seen.length = 0;
    const r = await exec(['search', 'x', '--limit', '0']);
    assert.equal(r.code, 2);
    assert.equal(seen.length, 0);
});

test('channel honours --limit', async () => {
    const r = await exec(['channel', '@x', '--limit', '1']);
    assert.equal(r.out, 'a\tA\n');
});

test('playlist prints id and title and sends the playlist as list', async () => {
    seen.length = 0;
    const r = await exec(['playlist', 'https://www.youtube.com/playlist?list=PL1']);
    assert.equal(r.code, 0);
    assert.equal(r.out, 'p1\tFirst\np2\tSecond\n');
    assert.equal(seen[0].path, '/playlist');
    assert.equal(seen[0].query.list, 'https://www.youtube.com/playlist?list=PL1');
});

test('playlist honours --limit and --json', async () => {
    assert.equal((await exec(['playlist', 'PL1', '--limit', '1'])).out, 'p1\tFirst\n');
    const data = JSON.parse((await exec(['playlist', 'PL1', '--limit', '1', '--json'])).out);
    assert.equal(data.title, 'My list');
    assert.equal(data.videos.length, 1);
});

test('an empty or private playlist says so instead of printing nothing', async () => {
    const r = await exec(['playlist', 'PLempty']);
    assert.equal(r.code, 0);
    assert.equal(r.out, '');
    assert.match(r.err, /No videos found/);
});

test('playlist without an argument is a usage error', async () => {
    seen.length = 0;
    const r = await exec(['playlist']);
    assert.equal(r.code, 2);
    assert.equal(seen.length, 0);
});

test('credits shows the balances', async () => {
    const r = await exec(['credits']);
    assert.match(r.out, /plan credits left: 90/);
});

test('a missing key explains how to get one', async () => {
    const r = await exec(['credits'], { key: null });
    assert.equal(r.code, 2);
    assert.match(r.err, /gyt login/);
});

test('an API error shows its status and code, exit 1', async () => {
    const r = await exec(['credits'], { key: 'sk_live_bad' });
    assert.equal(r.code, 1);
    assert.match(r.err, /401 INVALID_API_KEY/);
});

test('login verifies the key, then saves it with owner-only permissions', async () => {
    const r = await exec(['login'], { key: null, stdin: 'sk_live_good\n' });
    assert.equal(r.code, 0);
    const file = join(r.dir, 'config.json');
    assert.equal(JSON.parse(await readFile(file, 'utf8')).apiKey, 'sk_live_good');
    assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test('login refuses a key the API rejects and saves nothing', async () => {
    const r = await exec(['login'], { key: null, stdin: 'sk_live_bad\n' });
    assert.equal(r.code, 1);
    await assert.rejects(stat(join(r.dir, 'config.json')));
});

test('login refuses something that is not a key', async () => {
    const r = await exec(['login'], { key: null, stdin: 'hello\n' });
    assert.equal(r.code, 2);
});

for (const [command, list] of [['channel', '@long'], ['playlist', 'PLlong']]) {
    test(`${command} reads further pages only as far as --limit needs`, async () => {
        seen.length = 0;
        const r = await exec([command, list, '--limit', '3']);
        assert.equal(r.out, 'v1a\tA\nv1b\tB\nv2a\tA\n');
        assert.deepEqual(seen.map((request) => request.query.continuation), [undefined, '2']);
        seen.length = 0;
        assert.equal((await exec([command, list, '--limit', '2'])).out.split('\n').length, 3);
        assert.equal(seen.length, 1);
    });

    test(`${command} stops at the end of the list`, async () => {
        seen.length = 0;
        const data = JSON.parse((await exec([command, list, '--limit', '500', '--json'])).out);
        assert.deepEqual(data.videos.map((video) => video.id), ['v1a', 'v1b', 'v2a', 'v2b', 'v3a', 'v3b']);
        assert.equal(data.title, 'Page 1');
        assert.equal(data.has_more, false);
        assert.equal(data.continuation_token, undefined);
        assert.equal(seen.length, 3);
    });
}

test('videos already read are printed when a later page fails', async () => {
    const r = await exec(['channel', '@fails', '--limit', '50']);
    assert.equal(r.out, 'f1\tF\n');
    assert.equal(r.code, 1);
    assert.match(r.err, /402 PAYMENT_REQUIRED/);
});
