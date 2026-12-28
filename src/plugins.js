import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

function validatePlugin(plugin, file) {
  if (!plugin || typeof plugin !== 'object') {
    throw new Error(`Plugin ${file} has no default export`)
  }
  if (typeof plugin.name !== 'string' || plugin.name.length === 0) {
    throw new Error(`Plugin ${file} has no name`)
  }
  if (typeof plugin.description !== 'string') {
    throw new Error(`Plugin ${plugin.name} has no description`)
  }
  if (typeof plugin.usage !== 'string') {
    throw new Error(`Plugin ${plugin.name} has no usage`)
  }
  if (typeof plugin.execute !== 'function') {
    throw new Error(`Plugin ${plugin.name} has no execute function`)
  }
}

export async function loadPlugins(dir) {
  const plugins = new Map()
  const files = (await readdir(dir)).filter((file) => file.endsWith('.js')).sort()
  for (const file of files) {
    const module = await import(pathToFileURL(join(dir, file)).href)
    const plugin = module.default
    validatePlugin(plugin, file)
    if (plugins.has(plugin.name)) {
      throw new Error(`Duplicate plugin name: ${plugin.name}`)
    }
    plugins.set(plugin.name, { ...plugin, file })
  }
  return plugins
}
