import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { launcherCommands, powershellQuote, shellQuote, type ShimPaths } from '../src/main/control'

// The real Electron executable: the launchers run it in Node mode, as the app runs them with its own.
export const electronExecutable = createRequire(import.meta.url)('electron') as string

export type LauncherResult = { code: number | null; stdout: string; stderr: string }

export type Launcher = {
  shell: string
  // `stdin` is what the shell pipes into the command, for a `-` argument.
  run(args: readonly string[], stdin?: string): Promise<LauncherResult>
}

// Every shell an agent on this platform may use, each running the CLI exactly as the agent instructions
// tell it to. PowerShell runs under `Restricted`, the default policy of a Windows client, so a CI runner's
// permissive policy cannot hide a launcher that only works where scripts are allowed.
export function platformLaunchers(shims: ShimPaths, env: NodeJS.ProcessEnv): Launcher[] {
  const commands = launcherCommands(shims)
  const posixLine = (args: readonly string[]) => [commands.posix, ...args.map(shellQuote)].join(' ')
  if (process.platform !== 'win32') {
    return [{ shell: 'sh', run: (args, stdin) => execute('/bin/sh', ['-c', posixLine(args)], env, stdin) }]
  }

  const powershell = (executable: string): Launcher => ({
    shell: executable,
    run: (args, stdin) => {
      // A here-string takes the text literally, as an agent would write it; piping adds the final line break.
      const pipe = stdin === undefined ? '' : `@'\n${stdin.replace(/\r?\n$/, '')}\n'@ | `
      const script = [
        'Set-ExecutionPolicy -Scope Process -ExecutionPolicy Restricted -Force',
        `${pipe}${[commands.powershell, ...args.map(powershellQuote)].join(' ')}`,
        'exit $LASTEXITCODE'
      ].join('\n')
      return execute(executable, ['-NoProfile', '-NonInteractive', '-Command', script], env)
    }
  })
  // A bare `bash` may be WSL's, so Git Bash is run by its install path.
  const gitBash = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe')
  return [
    { shell: 'Git Bash', run: (args, stdin) => execute(gitBash, ['-c', posixLine(args)], env, stdin) },
    powershell('powershell.exe'),
    // PowerShell 7 is optional on a Windows desktop; the CI runner has it.
    ...(spawnSync('where.exe', ['pwsh.exe']).status === 0 ? [powershell('pwsh.exe')] : []),
    {
      shell: 'cmd.exe',
      run: (args, stdin) => {
        if (args.some((arg) => /["%]/.test(arg))) throw new Error('cmd.exe re-reads " and %: pass such text through stdin')
        const line = [commands.cmd, ...args.map((arg) => `"${arg}"`)].join(' ')
        return execute('cmd.exe', ['/d', '/s', '/c', `"${line}"`], env, stdin, true)
      }
    }
  ]
}

function execute(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  stdin = '',
  windowsVerbatimArguments = false
): Promise<LauncherResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, windowsVerbatimArguments })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
    child.stdin.end(stdin)
  })
}
