export const PROJECT_MEMORY_FILE_CHAR_LIMIT: number;

export function sharpshooterBankId(cwd: string, digest?: string): string;

export function projectMemoryRoot(
  env?: NodeJS.ProcessEnv,
  existsSync?: (target: string) => boolean,
): string;

export function sharpshooterBankDir(
  cwd: string,
  env?: NodeJS.ProcessEnv,
  existsSync?: (target: string) => boolean,
  digest?: string,
): string;

export function truncateMemoryFile(text: string): string;

export function renderProjectDecisionMemorySteer(
  files: Record<string, string | undefined>,
): string | null;

export function readProjectDecisionMemory(
  cwd: string,
  options?: {
    bankDir?: string;
    env?: NodeJS.ProcessEnv;
    existsSync?: (target: string) => boolean;
  },
): Promise<string | null>;
