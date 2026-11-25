import { build } from 'esbuild'
import { mkdir, copyFile, writeFile } from 'node:fs/promises'

const fixture = process.argv.includes('--fixture')
const output = fixture ? 'build/test' : 'build'
const plugins = fixture
  ? [
      {
        name: 'fixture-sites',
        setup(build) {
          build.onLoad({ filter: /[/\\]sites\.json$/ }, () => ({
            loader: 'json',
            contents: JSON.stringify([
              { id: 'pilot', name: 'Pilot', method: 'GET', target: 'https://pilot.invalid/' },
            ]),
          }))
        },
      },
    ]
  : []
await mkdir(output + '/pages', { recursive: true })
await build({
  entryPoints: ['pages/client.tsx'],
  outfile: output + '/pages/app.js',
  bundle: true,
  minify: true,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
for (const file of ['favicon.png', 'logo.svg'])
  await copyFile('public/' + file, output + '/pages/' + file)
await writeFile(
  output + '/pages/index.html',
  '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Мониторинг сайтов</title><link rel="stylesheet" href="/app.css"><div id="panel"></div><script defer src="/app.js"></script></html>'
)
await writeFile(
  output + '/pages/_routes.json',
  JSON.stringify({ version: 1, include: ['/*'], exclude: [] })
)
for (const [entry, outfile] of [
  ['pages/server.ts', output + '/pages/_worker.js'],
  ['worker/src/index.ts', output + '/cron.mjs'],
]) {
  await build({
    entryPoints: [entry],
    outfile,
    plugins,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
  })
}
