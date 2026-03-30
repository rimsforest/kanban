import { Hono } from "hono";
import { Database } from "bun:sqlite";

const db = new Database("kanban.db");
db.exec("PRAGMA journal_mode=WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    "column" TEXT NOT NULL DEFAULT 'todo',
    position INTEGER NOT NULL DEFAULT 0,
    assignee TEXT DEFAULT '',
    created_by TEXT DEFAULT '',
    team TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS activity_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    card_id TEXT,
    user_name TEXT DEFAULT '',
    team TEXT DEFAULT '',
    ts TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  )
`);
// seed default teams if empty
const teamCount = db.query("SELECT COUNT(*) as c FROM teams").get() as any;
if (teamCount.c === 0) {
  for (const t of ["개발", "디자인", "마케팅", "기획", "운영"]) {
    db.run("INSERT INTO teams (id, name) VALUES (?, ?)", [newId(), t]);
  }
}

function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

const app = new Hono();

// --- API ---

app.get("/api/teams", (c) => {
  const teams = db.query("SELECT * FROM teams ORDER BY name").all();
  return c.json(teams);
});

app.post("/api/teams", async (c) => {
  const body = await c.req.json();
  const name = body.name?.trim();
  if (!name) return c.json({ error: "name required" }, 400);
  const existing = db.query("SELECT * FROM teams WHERE name=?").get(name);
  if (existing) return c.json(existing);
  const id = newId();
  db.run("INSERT INTO teams (id, name) VALUES (?, ?)", [id, name]);
  return c.json({ id, name }, 201);
});

app.get("/api/cards", (c) => {
  const team = c.req.query("team");
  if (team) {
    const cards = db.query('SELECT * FROM cards WHERE team=? ORDER BY "column", position').all(team);
    return c.json(cards);
  }
  const cards = db.query('SELECT * FROM cards ORDER BY "column", position').all();
  return c.json(cards);
});

app.post("/api/cards", async (c) => {
  const body = await c.req.json();
  const id = newId();
  const col = body.column || "todo";
  const maxPos = db.query('SELECT COALESCE(MAX(position),0) as m FROM cards WHERE "column"=?').get(col) as any;
  db.run(
    'INSERT INTO cards (id, title, "column", position, assignee, created_by, team) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, body.title || "Untitled", col, (maxPos?.m ?? 0) + 1, body.assignee || "", body.created_by || "", body.team || ""]
  );
  db.run("INSERT INTO activity_log (action, card_id, user_name, team) VALUES (?, ?, ?, ?)", ["create", id, body.created_by || "", body.team || ""]);
  const card = db.query("SELECT * FROM cards WHERE id=?").get(id);
  return c.json(card, 201);
});

app.patch("/api/cards/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const existing = db.query("SELECT * FROM cards WHERE id=?").get(id) as any;
  if (!existing) return c.json({ error: "not found" }, 404);

  const title = body.title ?? existing.title;
  const col = body.column ?? existing.column;
  const position = body.position ?? existing.position;
  const assignee = body.assignee ?? existing.assignee;

  db.run(
    'UPDATE cards SET title=?, "column"=?, position=?, assignee=? WHERE id=?',
    [title, col, position, assignee, id]
  );
  const action = body.column !== undefined && body.column !== existing.column ? "move" : "update";
  db.run("INSERT INTO activity_log (action, card_id, user_name, team) VALUES (?, ?, ?, ?)", [action, id, body.acted_by || "", body.acted_team || ""]);
  const card = db.query("SELECT * FROM cards WHERE id=?").get(id);
  return c.json(card);
});

app.delete("/api/cards/:id", (c) => {
  const id = c.req.param("id");
  db.run("DELETE FROM cards WHERE id=?", [id]);
  db.run("INSERT INTO activity_log (action, card_id) VALUES (?, ?)", ["delete", id]);
  // Note: delete doesn't track user since it's a simple GET-style call
  return c.json({ ok: true });
});

// --- Bulk reorder (drag-and-drop) ---
app.post("/api/reorder", async (c) => {
  const body = await c.req.json<{ cardId: string; column: string; positions: string[] }>();
  const tx = db.transaction(() => {
    db.run('UPDATE cards SET "column"=? WHERE id=?', [body.column, body.cardId]);
    for (let i = 0; i < body.positions.length; i++) {
      db.run('UPDATE cards SET position=?, "column"=? WHERE id=?', [i, body.column, body.positions[i]]);
    }
  });
  tx();
  db.run("INSERT INTO activity_log (action, card_id, user_name, team) VALUES (?, ?, ?, ?)", ["move", body.cardId, body.acted_by || "", body.acted_team || ""]);
  return c.json({ ok: true });
});

// --- HTML ---
app.get("/", (c) => {
  return c.html(HTML);
});

const HTML = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Team Board</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f5f5f5;color:#333}

/* Login */
#login-screen{display:flex;align-items:center;justify-content:center;min-height:100vh}
.login-box{background:#fff;border:1px solid #ddd;border-radius:8px;padding:32px;width:340px;box-shadow:0 4px 20px rgba(0,0,0,.06)}
.login-box h2{font-size:18px;font-weight:600;margin-bottom:4px;color:#222}
.login-box p{font-size:13px;color:#888;margin-bottom:20px}
.login-box label{font-size:12px;font-weight:600;color:#555;display:block;margin-bottom:4px}
.login-box input,.login-box select{width:100%;padding:8px 10px;border:1px solid #ddd;border-radius:4px;font-size:13px;margin-bottom:14px}
.login-box select{appearance:auto}
.login-btn{width:100%;padding:10px;background:#222;color:#fff;border:none;border-radius:4px;font-size:14px;font-weight:500;cursor:pointer}
.login-btn:hover{background:#444}
.login-btn:disabled{background:#ccc;cursor:default}

/* App */
#app{display:none;padding:20px}
.header{display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;padding-bottom:14px;border-bottom:1px solid #ddd}
.header h1{font-size:20px;font-weight:600;color:#222}
.header-right{display:flex;align-items:center;gap:10px}
.user-info{font-size:12px;color:#888;display:flex;align-items:center;gap:6px}
.user-info .badge{background:#f0f0f0;padding:2px 8px;border-radius:10px;font-size:11px;color:#555}
.btn{padding:6px 14px;border:1px solid #ccc;background:#fff;border-radius:4px;font-size:13px;color:#555;cursor:pointer}
.btn:hover{border-color:#999;color:#222}
.btn-sm{padding:4px 10px;font-size:11px}
.board{display:flex;gap:14px;align-items:flex-start}
.column{flex:1;min-width:240px;max-width:400px;background:#fff;border:1px solid #ddd;border-radius:6px;padding:12px}
.col-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid #eee}
.col-title{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.5px;color:#555}
.col-count{font-size:11px;color:#999;background:#f0f0f0;padding:2px 6px;border-radius:8px}
.wip{font-size:10px;color:#c90;margin-left:4px}
.cards{min-height:40px}
.card{border:1px solid #ddd;border-radius:4px;padding:10px 12px;margin-bottom:8px;background:#fafafa;cursor:grab;transition:box-shadow .15s}
.card:hover{box-shadow:0 2px 8px rgba(0,0,0,.08);border-color:#bbb}
.card.sortable-ghost{opacity:.4}
.card-title{font-size:13px;font-weight:500;color:#222;outline:none}
.card-meta{display:flex;justify-content:space-between;align-items:center;font-size:11px;color:#999;margin-top:6px}
.card-by{font-size:10px;color:#bbb;margin-top:3px}
.avatar{width:18px;height:18px;border-radius:50%;background:#ddd;display:inline-flex;align-items:center;justify-content:center;font-size:9px;color:#888;font-weight:600;margin-right:3px}
.card-del{cursor:pointer;color:#ccc;font-size:14px}
.card-del:hover{color:#e55}
.done-col .card{opacity:.55}
.add-card{border:1px dashed #ccc;border-radius:4px;padding:8px;text-align:center;font-size:12px;color:#aaa;cursor:pointer;margin-top:4px}
.add-card:hover{border-color:#999;color:#666}
.team-tabs{display:flex;gap:6px;margin-bottom:16px;flex-wrap:wrap}
.team-tab{padding:5px 12px;border:1px solid #ddd;border-radius:14px;font-size:12px;color:#888;cursor:pointer;background:#fff}
.team-tab:hover{border-color:#999;color:#555}
.team-tab.active{background:#222;color:#fff;border-color:#222}
dialog{border:1px solid #ddd;border-radius:8px;padding:20px;min-width:320px;box-shadow:0 8px 30px rgba(0,0,0,.12)}
dialog::backdrop{background:rgba(0,0,0,.3)}
dialog h3{margin-bottom:14px;font-size:15px}
dialog input{width:100%;padding:8px 10px;border:1px solid #ddd;border-radius:4px;font-size:13px;margin-bottom:10px}
dialog .actions{display:flex;justify-content:flex-end;gap:8px;margin-top:6px}
</style>
</head>
<body>

<!-- Login Screen -->
<div id="login-screen">
  <div class="login-box">
    <h2>Team Board</h2>
    <p>이름과 팀을 선택하면 바로 시작합니다</p>
    <label>이름</label>
    <input id="login-name" placeholder="홍길동">
    <label>팀</label>
    <select id="login-team"><option value="">불러오는 중...</option></select>
    <button class="login-btn" id="login-btn" onclick="doLogin()">시작하기</button>
  </div>
</div>

<!-- App -->
<div id="app">
  <div class="header">
    <h1>Team Board</h1>
    <div class="header-right">
      <span class="user-info"><span id="cur-user"></span><span class="badge" id="cur-team-badge"></span></span>
      <button class="btn btn-sm" onclick="logout()">로그아웃</button>
      <button class="btn" onclick="openDialog()">+ 새 카드</button>
    </div>
  </div>
  <div class="team-tabs" id="team-tabs"></div>
  <div class="board">
    <div class="column" data-col="todo">
      <div class="col-header"><span class="col-title">To Do</span><span class="col-count" id="cnt-todo">0</span></div>
      <div class="cards" id="col-todo"></div>
      <div class="add-card" onclick="openDialog('todo')">+ 카드 추가</div>
    </div>
    <div class="column" data-col="doing">
      <div class="col-header"><span class="col-title">Doing<span class="wip">(max 3)</span></span><span class="col-count" id="cnt-doing">0</span></div>
      <div class="cards" id="col-doing"></div>
      <div class="add-card" onclick="openDialog('doing')">+ 카드 추가</div>
    </div>
    <div class="column done-col" data-col="done">
      <div class="col-header"><span class="col-title">Done</span><span class="col-count" id="cnt-done">0</span></div>
      <div class="cards" id="col-done"></div>
    </div>
  </div>
</div>

<dialog id="dlg">
  <h3>새 카드</h3>
  <input id="inp-title" placeholder="제목" autofocus>
  <input id="inp-assignee" placeholder="담당자 (선택)">
  <input type="hidden" id="inp-col" value="todo">
  <div class="actions">
    <button class="btn" onclick="dlg.close()">취소</button>
    <button class="btn" style="background:#222;color:#fff;border-color:#222" onclick="addCard()">추가</button>
  </div>
</dialog>

<script src="https://cdn.jsdelivr.net/npm/sortablejs@1.15.6/Sortable.min.js"></script>
<script>
const dlg=document.getElementById('dlg');
let cards=[];
let teams=[];
let me={name:'',team:''};
let activeTeamFilter='all';

// --- Login ---
async function initLogin(){
  const saved=localStorage.getItem('kanban_user');
  if(saved){
    me=JSON.parse(saved);
    showApp();
    return;
  }
  teams=await(await fetch('/api/teams')).json();
  const sel=document.getElementById('login-team');
  sel.innerHTML=teams.map(t=>'<option value="'+esc(t.name)+'">'+esc(t.name)+'</option>').join('');
  document.getElementById('login-screen').style.display='flex';
}

function doLogin(){
  const name=document.getElementById('login-name').value.trim();
  const team=document.getElementById('login-team').value;
  if(!name){document.getElementById('login-name').focus();return;}
  me={name,team};
  localStorage.setItem('kanban_user',JSON.stringify(me));
  showApp();
}

function logout(){
  localStorage.removeItem('kanban_user');
  me={name:'',team:''};
  document.getElementById('app').style.display='none';
  document.getElementById('login-screen').style.display='flex';
  document.getElementById('login-name').value='';
  initLogin();
}

async function showApp(){
  document.getElementById('login-screen').style.display='none';
  document.getElementById('app').style.display='block';
  document.getElementById('cur-user').textContent=me.name;
  document.getElementById('cur-team-badge').textContent=me.team;
  teams=await(await fetch('/api/teams')).json();
  renderTeamTabs();
  await load();
}

// --- Team Tabs ---
function renderTeamTabs(){
  const el=document.getElementById('team-tabs');
  let html='<div class="team-tab'+(activeTeamFilter==='all'?' active':'')+'" onclick="filterTeam(\\'all\\')">전체</div>';
  for(const t of teams){
    html+='<div class="team-tab'+(activeTeamFilter===t.name?' active':'')+'" onclick="filterTeam(\\''+esc(t.name)+'\\')">'+esc(t.name)+'</div>';
  }
  el.innerHTML=html;
}

function filterTeam(team){
  activeTeamFilter=team;
  renderTeamTabs();
  load();
}

// --- Board ---
async function load(){
  const url=activeTeamFilter==='all'?'/api/cards':'/api/cards?team='+encodeURIComponent(activeTeamFilter);
  cards=await(await fetch(url)).json();
  render();
  initSortable();
}

function render(){
  for(const col of['todo','doing','done']){
    const el=document.getElementById('col-'+col);
    const colCards=cards.filter(c=>c.column===col).sort((a,b)=>a.position-b.position);
    document.getElementById('cnt-'+col).textContent=colCards.length;
    el.innerHTML=colCards.map(c=>\`
      <div class="card" data-id="\${c.id}">
        <div class="card-title" contenteditable onblur="renameCard('\${c.id}',this.textContent)">\${esc(c.title)}</div>
        <div class="card-meta">
          <span>\${c.assignee?\`<span class="avatar">\${esc(c.assignee[0])}</span>\${esc(c.assignee)}\`:''}</span>
          <span class="card-del" onclick="delCard('\${c.id}')">&times;</span>
        </div>
        \${c.created_by?\`<div class="card-by">\${esc(c.created_by)} · \${esc(c.team)}</div>\`:''}
      </div>
    \`).join('');
  }
}

function esc(s){return s?s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'):''}

function openDialog(col){
  document.getElementById('inp-col').value=col||'todo';
  document.getElementById('inp-title').value='';
  document.getElementById('inp-assignee').value=me.name;
  dlg.showModal();
  document.getElementById('inp-title').focus();
}

async function addCard(){
  const title=document.getElementById('inp-title').value.trim();
  if(!title)return;
  const col=document.getElementById('inp-col').value;
  const assignee=document.getElementById('inp-assignee').value.trim();
  const card=await(await fetch('/api/cards',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title,column:col,assignee,created_by:me.name,team:me.team})})).json();
  cards.push(card);
  render();
  dlg.close();
  initSortable();
}

async function renameCard(id,title){
  title=title.trim();
  if(!title)return;
  await fetch('/api/cards/'+id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({title,acted_by:me.name,acted_team:me.team})});
  const c=cards.find(x=>x.id===id);
  if(c)c.title=title;
}

async function delCard(id){
  await fetch('/api/cards/'+id,{method:'DELETE'});
  cards=cards.filter(c=>c.id!==id);
  render();
  initSortable();
}

function initSortable(){
  for(const col of['todo','doing','done']){
    const el=document.getElementById('col-'+col);
    if(el._sortable)el._sortable.destroy();
    el._sortable=new Sortable(el,{
      group:'board',animation:150,ghostClass:'sortable-ghost',
      onEnd:async function(evt){
        const cardId=evt.item.dataset.id;
        const newCol=evt.to.id.replace('col-','');
        const positions=[...evt.to.children].map(c=>c.dataset.id).filter(Boolean);
        await fetch('/api/reorder',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cardId,column:newCol,positions,acted_by:me.name,acted_team:me.team})});
        const card=cards.find(c=>c.id===cardId);
        if(card)card.column=newCol;
        positions.forEach((pid,i)=>{const pc=cards.find(c=>c.id===pid);if(pc){pc.position=i;pc.column=newCol;}});
        for(const c of['todo','doing','done']){
          document.getElementById('cnt-'+c).textContent=cards.filter(x=>x.column===c).length;
        }
      }
    });
  }
}

document.getElementById('inp-title').addEventListener('keydown',e=>{if(e.key==='Enter')addCard()});
document.getElementById('inp-assignee').addEventListener('keydown',e=>{if(e.key==='Enter')addCard()});
document.getElementById('login-name').addEventListener('keydown',e=>{if(e.key==='Enter')doLogin()});

initLogin();
</script>
</body>
</html>`;

export default {
  port: 3000,
  fetch: app.fetch,
};

console.log("Kanban board running at http://localhost:3000");
