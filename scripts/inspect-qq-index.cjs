const { DatabaseSync } = require('node:sqlite')
const path = 'C:/Users/chuyu/AppData/Local/dsh-qqnt-chat-export/work/index.sqlite'
const db = new DatabaseSync(path, { readOnly: true })
const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' ORDER BY name").all()
for (const table of tables) {
  console.log('\n--- ' + table.name + ' ---')
  console.log(table.sql)
}
console.log('\nWebSocket:', typeof WebSocket, 'Node:', process.version)
db.close()
