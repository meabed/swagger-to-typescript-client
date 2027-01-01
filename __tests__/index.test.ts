import { execSync } from 'child_process';
import fs, { readFileSync } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { resolveFromCwd } from '../src/utils';

const rootDir: string = path.resolve(__dirname, '..');
const swaggerPath: string = './__tests__/fixtures/swagger-1.json';
const outputPath: string = './__tests__/sdk';
const resolvedOutputPath: string = path.resolve(rootDir, outputPath);
const publishPkgName: string = '@websitecom/test-pkg';

beforeAll((): void => {
  fs.rmSync(resolvedOutputPath, { recursive: true, force: true });
});

afterAll((): void => {
  fs.rmSync(resolvedOutputPath, { recursive: true, force: true });
});

describe('test', (): void => {
  it('should check template files exists', async (): Promise<void> => {
    const files: string[] = fs.readdirSync(path.join(rootDir, 'template'));
    expect(files.includes('client-method.tmpl')).toBeTruthy();
    expect(files.includes('client.tmpl')).toBeTruthy();
    expect(files.includes('index.tmpl')).toBeTruthy();
    expect(files.includes('types.tmpl')).toBeTruthy();
  });

  it('should check static files exists', async (): Promise<void> => {
    const files: string[] = fs.readdirSync(path.join(rootDir, 'template', 'static'));

    expect(files.includes('build.sh')).toBeTruthy();
    expect(files.includes('dtsgen.ts')).toBeTruthy();
    expect(files.includes('package.json')).toBeTruthy();
    expect(files.includes('tsconfig.json')).toBeTruthy();
  });

  it('should generate sdk', async (): Promise<void> => {
    fs.rmSync(resolvedOutputPath, { recursive: true, force: true });
    const cmd: string = `ts-node --transpile-only index.ts --pkg ${publishPkgName} --output ${outputPath} --swagger ${swaggerPath}`;
    expect(execSync(cmd, { cwd: rootDir })).toBeDefined();
  });
  it('should generate sdk with same pkgName', async (): Promise<void> => {
    const outputPackageJson: any = JSON.parse(readFileSync(`${outputPath}/package.json`, { encoding: 'utf8' }));
    await expect(outputPackageJson.name).toEqual(publishPkgName);
  });

  // testing if all the files got generated
  it('should exists package json in the sdk', async (): Promise<void> => {
    expect(fs.existsSync(`${path.join(__dirname, '../', outputPath)}/package.json`)).toEqual(true);
  });

  it('should exists tsconfig.json in the sdk', async (): Promise<void> => {
    expect(fs.existsSync(`${path.join(__dirname, '../', outputPath)}/tsconfig.json`)).toEqual(true);
  });

  it('should exists dtsgen.ts in the sdk', async (): Promise<void> => {
    expect(fs.existsSync(`${path.join(__dirname, '../', outputPath)}/dtsgen.ts`)).toEqual(true);
  });

  it('should exists build.sh in the sdk', async (): Promise<void> => {
    expect(fs.existsSync(`${path.join(__dirname, '../', outputPath)}/build.sh`)).toEqual(true);
  });

  it('should exists typings in the sdk', async (): Promise<void> => {
    expect(fs.existsSync(`${path.join(__dirname, '../', outputPath)}/src/types.ts`)).toEqual(true);
  });

  it('should exists swagger.json in the sdk', async (): Promise<void> => {
    expect(fs.existsSync(`${path.join(__dirname, '../', outputPath)}/src/swagger.json`)).toEqual(true);
  });

  it('should exists clients.ts in the sdk', async (): Promise<void> => {
    expect(fs.existsSync(`${path.join(__dirname, '../', outputPath)}/src/client.ts`)).toEqual(true);
  });

  it('should exists root index.ts in the sdk', async (): Promise<void> => {
    expect(fs.existsSync(`${path.join(__dirname, '../', outputPath)}/src/index.ts`)).toEqual(true);
  });

  it('should fail to generate sdk on same location', async (): Promise<void> => {
    await expect(await generateWithSameParam(swaggerPath, outputPath, publishPkgName)).toHaveProperty('status', 1);
  });

  it('should fail to generate sdk with invalid json', async (): Promise<void> => {
    const swaggerPath: string = '/__tests__/fixtures/invalid-swagger.json';
    await expect(await passInvalidParam(swaggerPath, outputPath, publishPkgName)).toHaveProperty('status', 1);
  });

  it('should fail to generate sdk with swagger having missing paths', async (): Promise<void> => {
    const swaggerPath: string = '/__tests__/fixtures/missing-paths.json';
    await expect(await passInvalidParam(swaggerPath, outputPath, publishPkgName)).toHaveProperty('status', 1);
  });

  it('should fail to generate sdk with no swagger provided', async (): Promise<void> => {
    const swaggerPath: string = '';
    await expect(await passInvalidParam(swaggerPath, outputPath, publishPkgName)).toHaveProperty('status', 1);
  });

  it('should fail to generate sdk with swagger in txt format', async (): Promise<void> => {
    const swaggerPath: string = '/__tests__/fixtures/swagger.txt';
    await expect(await passInvalidParam(swaggerPath, outputPath, publishPkgName)).toHaveProperty('status', 1);
  });
  it('should fail to generate sdk with no outputPath', async (): Promise<void> => {
    const outputPath: string = '';
    await expect(await passInvalidParam(swaggerPath, outputPath, publishPkgName)).toHaveProperty('status', 1);
  });

  it('should fail to generate sdk with no pkgName', async (): Promise<void> => {
    const publishPkgName: string = '';
    await expect(await passInvalidParam(swaggerPath, outputPath, publishPkgName)).toHaveProperty('status', 1);
  });

  it('should generate and build sdk without relying on unix cp, rm, or bash commands', (): void => {
    const tmpRoot: string = fs.mkdtempSync(path.join(os.tmpdir(), 's2ts-no-unix-'));
    const stubBinDir: string = path.join(tmpRoot, 'bin');
    const sdkOutDir: string = path.join(tmpRoot, 'sdk');
    fs.mkdirSync(stubBinDir, { recursive: true });

    const unixCommands: string[] = ['cp', 'rm', 'bash'];
    if (process.platform === 'win32') {
      unixCommands.forEach((cmdName: string): void => {
        fs.writeFileSync(path.join(stubBinDir, `${cmdName}.cmd`), `@echo '${cmdName}' is not recognized as an internal or external command 1>&2\r\n@exit /b 1\r\n`);
      });
    } else {
      unixCommands.forEach((cmdName: string): void => {
        const stubPath: string = path.join(stubBinDir, cmdName);
        fs.writeFileSync(stubPath, `#!/bin/sh\necho "'${cmdName}' is not recognized as an internal or external command" >&2\nexit 127\n`);
        fs.chmodSync(stubPath, 0o755);
      });
    }

    const pathDelimiter: string = process.platform === 'win32' ? ';' : ':';
    const envWithStubs: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${stubBinDir}${pathDelimiter}${process.env.PATH || ''}`,
    };

    try {
      const cmd: string = `ts-node --transpile-only index.ts --pkg ${publishPkgName} --output "${sdkOutDir}" --swagger ${swaggerPath}`;
      expect(execSync(cmd, { cwd: rootDir, env: envWithStubs })).toBeDefined();
      expect(fs.existsSync(path.join(sdkOutDir, 'package.json'))).toBe(true);
      expect(fs.existsSync(path.join(sdkOutDir, 'dist', 'index.js'))).toBe(true);
      expect(fs.existsSync(path.join(sdkOutDir, 'dist', 'index.d.ts'))).toBe(true);
      expect(fs.existsSync(path.join(sdkOutDir, 'dist', 'swagger.json'))).toBe(true);
      expect(fs.existsSync(path.join(sdkOutDir, 'dist', 'api.d.ts'))).toBe(true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('should resolve relative and absolute paths cleanly in resolveFromCwd', (): void => {
    expect(resolveFromCwd('')).toBe('');
    expect(resolveFromCwd('./__tests__/fixtures/swagger-1.json')).toBe(path.resolve(process.cwd(), './__tests__/fixtures/swagger-1.json'));
    const absPath: string = path.resolve(os.tmpdir(), 'example-sdk');
    expect(resolveFromCwd(absPath)).toBe(absPath);
  });
});

async function passInvalidParam(swaggerPath: string, outputPath: string, publishPkgName: string): Promise<Buffer | Error> {
  let execOutput: Buffer;
  try {
    fs.rmSync(resolvedOutputPath, { recursive: true, force: true });
    execOutput = execSync(`ts-node --transpile-only index.ts --pkg ${publishPkgName} --output ${outputPath} --swagger ${swaggerPath}`, { cwd: rootDir });
  } catch (e) {
    execOutput = e;
  }
  return execOutput;
}

async function generateWithSameParam(swaggerPath: string, outputPath: string, publishPkgName: string): Promise<Buffer | Error> {
  let execOutput: Buffer;
  try {
    execOutput = execSync(`ts-node --transpile-only index.ts --pkg ${publishPkgName} --output ${outputPath} --swagger ${swaggerPath}`, { cwd: rootDir });
  } catch (e) {
    execOutput = e;
  }

  return execOutput;
}
