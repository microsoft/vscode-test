import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, expect, test, vi } from 'vitest';
import { download } from './download.js';
import { SilentReporter } from './progress.js';
import * as request from './request.js';

afterEach(() => {
	vi.restoreAllMocks();
});

test('checks a cached insiders build against the latest build of its own platform', async () => {
	const platform = 'server-linux-x64';
	const cachePath = await fs.mkdtemp(join(tmpdir(), 'vscode-test-insiders-'));
	const installed = join(cachePath, `vscode-${platform}-insiders`);
	await fs.mkdir(installed);
	await fs.writeFile(join(installed, 'is-complete'), '');
	await fs.writeFile(join(installed, 'product.json'), JSON.stringify({ commit: 'abc', date: '2026-01-01' }));
	const getJSON = vi.spyOn(request, 'getJSON').mockResolvedValue({ version: 'abc', timestamp: 0 });

	try {
		await download({ platform, version: 'insiders', cachePath, reporter: new SilentReporter() });

		expect(getJSON.mock.calls[0][0]).toContain(`/api/update/${platform}/insider/latest`);
	} finally {
		await fs.rm(cachePath, { recursive: true, force: true });
	}
});
