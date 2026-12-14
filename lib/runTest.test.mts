/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { runTests } from './runTest.js';

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('child_process', () => ({ spawn }));

describe('runTests', () => {
	beforeEach(() => {
		spawn.mockReset();
		spawn.mockImplementation(() => {
			const cmd = Object.assign(new EventEmitter(), {
				pid: undefined,
				stdout: new PassThrough(),
				stderr: new PassThrough(),
			});
			setImmediate(() => cmd.emit('exit', 0, null));
			return cmd;
		});
	});

	const run = async (enableWorkspaceTrust?: boolean) => {
		await runTests({
			vscodeExecutablePath: '/path/to/code',
			extensionDevelopmentPath: '/path/to/extension',
			extensionTestsPath: '/path/to/tests',
			enableWorkspaceTrust,
		});
		return spawn.mock.calls[0][1] as string[];
	};

	test('passes --disable-workspace-trust by default', async () => {
		expect(await run()).toContain('--disable-workspace-trust');
	});

	test('passes --disable-workspace-trust when enableWorkspaceTrust is false', async () => {
		expect(await run(false)).toContain('--disable-workspace-trust');
	});

	test('omits --disable-workspace-trust when enableWorkspaceTrust is true', async () => {
		expect(await run(true)).not.toContain('--disable-workspace-trust');
	});
});
