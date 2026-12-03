// A JSON file beside the tasks (the last triage run, the list's ⌘Z history): read as a value, or
// null when it is missing or not JSON; written beside it and renamed over it, so a reader never
// sees half of it.

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch {
    return null
  }
}

export async function writeJson(path: string, value: unknown, indent?: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Math.floor(Math.random() * 1e9).toString(36)}.tmp`
  await writeFile(temp, `${JSON.stringify(value, null, indent)}\n`, 'utf8')
  await rename(temp, path).catch(async (error: unknown) => {
    await unlink(temp).catch(() => undefined)
    throw error
  })
}
