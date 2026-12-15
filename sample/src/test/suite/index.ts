import { glob } from 'node:fs/promises';
import * as path from 'path';
import { fileURLToPath } from 'url';
import Mocha from 'mocha';

export function run(_testsRoot: string, cb: (error: unknown, failures?: number) => void): void {
	const testsRoot = path.dirname(fileURLToPath(import.meta.url));

	// Create the mocha test
	const mocha = new Mocha({
		ui: 'tdd',
	});

	async function runSuite() {
		for await (const file of glob('**/*.test.js', { cwd: testsRoot })) {
			mocha.addFile(path.resolve(testsRoot, file));
		}

		// Load files via dynamic import so ESM test modules resolve correctly
		await mocha.loadFilesAsync();

		mocha.run((failures) => {
			cb(null, failures);
		});
	}

	runSuite().catch(cb);
}
