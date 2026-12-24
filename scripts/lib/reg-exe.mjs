// reg.exe by its full path under the system root: Windows looks for a bare program name in the
// current directory first, so a `reg.exe` planted there would run instead.
import path from 'node:path'

export const REG_EXE = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
