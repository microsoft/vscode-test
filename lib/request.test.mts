/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
import { EventEmitter, once } from 'events';
import { PassThrough } from 'stream';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { getJSON } from './request.js';
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('https', async (importOriginal) => ({ ...(await importOriginal<typeof import('https')>()), get }));
describe('getJSON', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});
	test('rejects with an Error naming the URL and status on a non-200 response', { timeout: 5_000 }, async () => {
		const api = 'https://update.code.visualstudio.com/api/releases/stable';
		const res = Object.assign(new PassThrough(), { statusCode: 404 });
		get.mockImplementation((_url, _options, callback) => {
			setImmediate(() => {
				callback(res);
				res.end('Not Found');
			});
			return new EventEmitter();
		});
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		const ended = once(res, 'end');
		const result = getJSON(api, 1000);
		await expect(result).rejects.toBeInstanceOf(Error);
		await expect(result).rejects.toThrow(`${api}: status 404`);
		await ended;
		expect(consoleError).not.toHaveBeenCalled();
	});
});
