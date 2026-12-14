/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as cp from 'child_process';
import { DownloadOptions, downloadAndUnzipVSCode } from './download';
import { getProfileArguments, killTree } from './util';

export interface TestOptions extends Partial<DownloadOptions> {
	/**
	 * The VS Code executable path used for testing.
	 *
	 * If not passed, will use `options.version` to download a copy of VS Code for testing.
	 * If `version` is not specified either, will download and use latest stable release.
	 */
	vscodeExecutablePath?: string;

	/**
	 * Whether VS Code should be launched using default settings and extensions
	 * installed on this machine. If `false`, then separate directories will be
	 * used inside the `.vscode-test` folder within the project.
	 *
	 * Defaults to `false`.
	 */
	reuseMachineInstall?: boolean;

	/**
	 * Absolute path to the extension root. Passed to `--extensionDevelopmentPath`.
	 * Must include a `package.json` Extension Manifest.
	 */
	extensionDevelopmentPath: string | string[];

	/**
	 * Absolute path to the extension tests runner. Passed to `--extensionTestsPath`.
	 * Can be either a file path or a directory path that contains an `index.js`.
	 * Must export a `run` function of the following signature:
	 *
	 * ```ts
	 * function run(): Promise<void>;
	 * ```
	 *
	 * When running the extension test, the Extension Development Host will call this function
	 * that runs the test suite. This function should throws an error if any test fails.
	 *
	 * The first argument is the path to the file specified in `extensionTestsPath`.
	 *
	 */
	extensionTestsPath: string;

	/**
	 * Environment variables being passed to the extension test script.
	 */
	extensionTestsEnv?: {
		[key: string]: string | undefined;
	};

	/**
	 * Writable stream where stdout from the child process will be forwarded.
	 *
	 * If not specified, `process.stdout` will be used.
	 */
	stdout?: NodeJS.WritableStream;

	/**
	 * Writable stream where stderr from the child process will be forwarded.
	 *
	 * If not specified, `process.stderr` will be used.
	 */
	stderr?: NodeJS.WritableStream;

	/**
	 * A list of launch arguments passed to VS Code executable, in addition to `--extensionDevelopmentPath`
	 * and `--extensionTestsPath` which are provided by `extensionDevelopmentPath` and `extensionTestsPath`
	 * options.
	 *
	 * If the first argument is a path to a file/folder/workspace, the launched VS Code instance
	 * will open it.
	 *
	 * See `code --help` for possible arguments.
	 */
	launchArgs?: string[];

	/**
	 * Whether to keep workspace trust enabled, for example to test an extension
	 * in Restricted Mode. If `false`, `--disable-workspace-trust` is passed to
	 * VS Code.
	 *
	 * Defaults to `false`.
	 */
	enableWorkspaceTrust?: boolean;
}

/**
 * Run VS Code extension test
 *
 * @returns The exit code of the command to launch VS Code extension test
 */
export async function runTests(options: TestOptions): Promise<number> {
	if (!options.vscodeExecutablePath) {
		options.vscodeExecutablePath = await downloadAndUnzipVSCode(options);
	}

	let args = [
		// https://github.com/microsoft/vscode/issues/84238
		'--no-sandbox',
		// https://github.com/microsoft/vscode-test/issues/221
		'--disable-gpu-sandbox',
		// https://github.com/microsoft/vscode-test/issues/120
		'--disable-updates',
		'--skip-welcome',
		'--skip-release-notes',
		'--no-cached-data',
		...(options.enableWorkspaceTrust ? [] : ['--disable-workspace-trust']),
		'--extensionTestsPath=' + options.extensionTestsPath,
	];

	if (Array.isArray(options.extensionDevelopmentPath)) {
		args.push(...options.extensionDevelopmentPath.map((devPath) => `--extensionDevelopmentPath=${devPath}`));
	} else {
		args.push(`--extensionDevelopmentPath=${options.extensionDevelopmentPath}`);
	}

	if (options.launchArgs) {
		args = options.launchArgs.concat(args);
	}

	if (!options.reuseMachineInstall) {
		args.push(...getProfileArguments(args));
	}

	return innerRunTests(
		options.vscodeExecutablePath,
		args,
		options.stdout ?? process.stdout,
		options.stderr ?? process.stderr,
		options.extensionTestsEnv,
	);
}
const SIGINT = 'SIGINT';

async function innerRunTests(
	executable: string,
	args: string[],
	stdout: NodeJS.WritableStream,
	stderr: NodeJS.WritableStream,
	testRunnerEnv?: {
		[key: string]: string | undefined;
	},
): Promise<number> {
	const fullEnv = Object.assign({}, process.env, testRunnerEnv);
	const shell = process.platform === 'win32' && executable.endsWith('.cmd');
	if (shell) {
		executable = `"${executable}"`;
		args = args.map((arg) => `"${arg}"`);
	}
	const cmd = cp.spawn(executable, args, { env: fullEnv, shell });

	let exitRequested = false;
	const ctrlc1 = () => {
		process.removeListener(SIGINT, ctrlc1);
		process.on(SIGINT, ctrlc2);
		console.log('Closing VS Code gracefully. Press Ctrl+C to force close.');
		exitRequested = true;
		cmd.kill(SIGINT); // this should cause the returned promise to resolve
	};

	const ctrlc2 = () => {
		console.log('Closing VS Code forcefully.');
		process.removeListener(SIGINT, ctrlc2);
		exitRequested = true;
		killTree(cmd.pid!, true);
	};

	const prom = new Promise<number>((resolve, reject) => {
		if (cmd.pid) {
			process.on(SIGINT, ctrlc1);
		}

		cmd.stdout.on('data', (d) => stdout.write(d));
		cmd.stderr.on('data', (d) => stderr.write(d));

		cmd.on('error', function (data) {
			console.log('Test error: ' + data.toString());
		});

		let finished = false;
		function onProcessClosed(code: number | null, signal: NodeJS.Signals | null): void {
			if (finished) {
				return;
			}
			finished = true;
			console.log(`Exit code:   ${code ?? signal}`);

			// fix: on windows, it seems like these descriptors can linger for an
			// indeterminate amount of time, causing the process to hang.
			cmd.stdout.destroy();
			cmd.stderr.destroy();

			if (code !== 0) {
				reject(new TestRunFailedError(code ?? undefined, signal ?? undefined));
			} else {
				resolve(0);
			}
		}

		cmd.on('close', onProcessClosed);
		cmd.on('exit', onProcessClosed);
	});

	let code: number;
	try {
		code = await prom;
	} finally {
		process.removeListener(SIGINT, ctrlc1);
		process.removeListener(SIGINT, ctrlc2);
	}

	// exit immediately if we handled a SIGINT and no one else did
	if (exitRequested && process.listenerCount(SIGINT) === 0) {
		process.exit(1);
	}

	return code;
}

export class TestRunFailedError extends Error {
	constructor(
		public readonly code: number | undefined,
		public readonly signal: string | undefined,
	) {
		super(signal ? `Test run terminated with signal ${signal}` : `Test run failed with code ${code}`);
	}
}
