import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { openStorage } from './storage.mjs'
import { createSync, snapshot } from './sync.mjs'

test('selective sync, files, two-device merges and stale conflict choices', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'moodboard-sync-'))
  const databases = []
  t.after(async () => {
    for (const store of databases) store.close()
    await rm(dir, { recursive: true })
  })
  async function create(name) {
    const store = await openStorage(join(dir, name), 'local')
    databases.push(store)
    return store
  }
  const remote = await create('cloud')
  remote.transaction = action => action(remote.db)
  let calls = 0
  const connect = async () => { calls++; return remote }
  const a = await create('a'), b = await create('b')
  const first = createSync(a, connect, join(dir,'a')), second = createSync(b, connect, join(dir,'b'))
  const sync = { action: 'sync' }
  const settings = { action: 'settings', mode: 'manual', media: 'supabase', excluded: ['pairs'] }
  for (const id of ['work','private']) a.db.run('INSERT INTO spaces VALUES (?,?,?)', id, id, '')
  function node(id,type,content={}) {
    a.db.run('INSERT INTO nodes(id,space,type,title,content,x,y) VALUES (?,?,?,?,?,?,?)',id,'work',type,id,JSON.stringify(content),0,4)
  }
  const todo = {items:[{id:'one',text:'task',done:false},{id:'two',text:'task',done:false}]}
  node('t','todo',todo)
  node('p','pairs')
  node('f','file')
  a.db.run("INSERT INTO edges VALUES ('edge','work','t','p')")
  a.db.run("INSERT INTO entry_edges VALUES ('task-1','work','t','f','one','node')")
  a.db.run("INSERT INTO files VALUES ('doc','f','file.txt','text/plain',3,NULL)")
  await a.objects.put('doc',Readable.from(['abc']))
  await assert.rejects(first.run('work',sync),/manual/)
  await first.run('work',settings)
  await first.list(false)
  assert.equal(calls,0)
  await first.run('work',sync)
  assert.equal(snapshot(remote.db,'private').space,null)
  const cloud = snapshot(remote.db,'work')
  assert.deepEqual(Object.keys(cloud.nodes),['t','f'])
  assert.deepEqual(Object.keys(cloud.edges),['task-1'])
  assert.deepEqual(first.status('work').pending,[])
  assert.equal((await second.list(true)).available.length,1)
  await second.run('work',{action:'restore'})
  assert.equal(await readFile(join(dir,'b','files','doc'),'utf8'),'abc')
  assert.deepEqual(snapshot(b.db,'work'),cloud)
  function edit(store, index, text) {
    const data = snapshot(store.db,'work').nodes.t.content
    data.items[index].text = text
    store.db.run("UPDATE nodes SET content=? WHERE id='t'", JSON.stringify(data))
  }
  edit(a,0,'A')
  edit(b,1,'B')
  await first.run('work',sync)
  await second.run('work',sync)
  assert.deepEqual(snapshot(b.db,'work').nodes.t.content.items.map(i=>i.text),['A','B'])
  edit(a,0,'apple')
  edit(b,0,'banana')
  await second.run('work',sync)
  const clash = await first.run('work',sync)
  assert.equal(clash.conflicts.length,1)
  edit(b,0,'orange')
  await second.run('work',sync)
  await assert.rejects(first.run('work',{...sync,choice:'local',revision:clash.revision}),/changed/)
  const next = await first.run('work',sync)
  await first.run('work',{...sync,choice:'both',revision:next.revision})
  const copy = a.db.one("SELECT id FROM spaces WHERE name LIKE '%local copy%'")
  assert.equal(first.status(copy.id).mode,'local')
  assert.equal(Object.values(snapshot(a.db,copy.id).nodes).find(n=>n.type==='todo').content.items[0].text,'apple')
  assert.equal(snapshot(a.db,'work').nodes.t.content.items[0].text,'orange')
  await first.run('work',{...settings,mode:'local'})
  await assert.rejects(first.run('work',{action:'unlink',confirm:'oops'}))
  await first.run('work',{action:'unlink',confirm:'work'})
  assert.equal(snapshot(remote.db,'work').space,null)
  assert.ok(snapshot(a.db,'work').nodes.p)
  await assert.rejects(second.run('work',sync),/missing/)
})
