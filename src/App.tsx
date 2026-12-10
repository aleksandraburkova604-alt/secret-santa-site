import { useEffect, useMemo, useState } from 'react'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { ArrowRight, Copy, Gift, Link2, LockKeyhole, Moon, Plus, Sparkles, Users, WandSparkles, X } from 'lucide-react'

type Room = { id:string; name:string; budget:number; event_date:string|null; invite_code:string; status:'open'|'started' }
type Person = { id:string; name:string; wishlist:{title:string,url:string}[] }
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string|undefined
const supabaseKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY) as string|undefined
const db: SupabaseClient|null = supabaseUrl && supabaseKey ? createClient(supabaseUrl,supabaseKey) : null
const makeToken = () => crypto.randomUUID()
const storeKey = (code:string) => `santa:${code.toUpperCase()}`
const readSession = (code:string) => { try{return JSON.parse(localStorage.getItem(storeKey(code))||'{}')}catch{return {}} }
const saveSession = (code:string, data:any) => localStorage.setItem(storeKey(code),JSON.stringify(data))
const origin = window.location.origin
const pathCode = window.location.pathname.match(/\/r\/([A-Za-z0-9]+)/)?.[1]?.toUpperCase() || ''
const fmt = (n:number) => new Intl.NumberFormat('ru-RU').format(n)

export default function App(){
 const [page,setPage]=useState(pathCode?'join':'home')
 const [room,setRoom]=useState<Room|null>(null)
 const [people,setPeople]=useState<Person[]>([])
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const [roomName,setRoomName]=useState('Наша новогодняя компания')
 const [hostName,setHostName]=useState('')
 const [budget,setBudget]=useState('2000')
 const [eventDate,setEventDate]=useState('2026-12-25')
 const [joinName,setJoinName]=useState('')
 const [wishlist,setWishlist]=useState<{title:string,url:string}[]>([])
 const [wishTitle,setWishTitle]=useState('')
 const [wishUrl,setWishUrl]=useState('')
 const [reveal,setReveal]=useState<Person|null>(null)
 const [inviteCopied,setInviteCopied]=useState(false)
 const code=pathCode
 const inviteUrl=useMemo(()=>code?`${origin}/r/${code}`:'',[code])

 useEffect(()=>{ if(code) loadRoom(code) },[])
 async function loadRoom(c:string){
  if(!db){setError('Сайт ещё не подключён к базе: в настройках Netlify нужно указать VITE_SUPABASE_PUBLISHABLE_KEY.');return}
  setBusy(true);setError('')
  const {data,error}=await db.rpc('get_room',{p_invite_code:c})
  if(error||!data){setError(error?.message||'Комната не найдена. Проверьте ссылку.');setBusy(false);return}
  setRoom(data.room)
  setPeople(data.participants||[])
  const session=readSession(c)
  if(session.participant_token){setPage('member');await loadWishlist(session.participant_token)}
  else if(session.host_token)setPage('host')
  else setPage('join')
  setBusy(false)
 }
 async function loadWishlist(token:string){
  const {data,error}=await db!.rpc('get_my_wishlist',{p_token:token})
  if(!error&&data?.items)setWishlist(data.items)
 }
 async function createRoom(){
  if(!db){setError('Сайт ещё не подключён к базе: в настройках Netlify нужно указать VITE_SUPABASE_PUBLISHABLE_KEY.');return}
  if(!roomName.trim()||!hostName.trim()||Number(budget)<=0){setError('Заполните название, своё имя и корректный бюджет.');return}
  setBusy(true);setError('')
  const hostToken=makeToken()
  const {data,error}=await db.rpc('create_room',{p_name:roomName.trim(),p_budget:Number(budget),p_event_date:eventDate||null,p_host_name:hostName.trim(),p_host_token:hostToken})
  if(error){setError(error.message);setBusy(false);return}
  saveSession(data.invite_code,{host_token:hostToken})
  window.location.href=`/r/${data.invite_code}`
 }
 async function joinRoom(){
  if(!db||!room)return
  if(!joinName.trim()){setError('Введи своё имя.');return}
  setBusy(true);setError('')
  const token=makeToken()
  const {data,error}=await db.rpc('join_room',{p_invite_code:code,p_name:joinName.trim(),p_token:token})
  if(error){setError(error.message);setBusy(false);return}
  saveSession(code,{participant_token:token})
  setPage('member');await loadWishlist(token)
  await loadRoomPeople();setBusy(false)
 }
 async function loadRoomPeople(){
  if(!db)return
  const {data}=await db.rpc('get_room',{p_invite_code:code})
  if(data){setRoom(data.room);setPeople(data.participants||[])}
 }
 async function addWish(){
  if(!wishTitle.trim()){setError('Напиши, что хотелось бы получить.');return}
  if(wishUrl){try{const u=new URL(wishUrl);if(!['http:','https:'].includes(u.protocol))throw 0}catch{setError('Проверь ссылку. Используй полный адрес https://');return}}
  setWishlist(v=>[...v,{title:wishTitle.trim(),url:wishUrl.trim()}]);setWishTitle('');setWishUrl('');setError('')
 }
 async function saveWishes(){
  const token=readSession(code).participant_token
  if(!token||!db)return
  setBusy(true);const {error}=await db.rpc('save_my_wishlist',{p_token:token,p_items:wishlist})
  setError(error?.message||'Виш-лист сохранён ✨');setBusy(false)
 }
 async function startDraw(){
  const token=readSession(code).host_token
  if(!token||!db)return
  if(!confirm('Запустить жеребьёвку? После этого состав участников нельзя будет изменить.'))return
  setBusy(true);setError('')
  const {data,error}=await db.rpc('start_draw',{p_host_token:token})
  if(error)setError(error.message);else{setRoom(r=>r?{...r,status:'started'}:r);setError('Жеребьёвка завершена! Участники могут открыть свои секретные страницы.')}
  setBusy(false)
 }
 async function revealMyPerson(){
  const token=readSession(code).participant_token
  if(!token||!db)return
  setBusy(true);setError('')
  const {data,error}=await db.rpc('reveal_my_match',{p_token:token})
  if(error)setError(error.message);else setReveal(data)
  setBusy(false)
 }
 async function copyInvite(){
  await navigator.clipboard.writeText(inviteUrl);setInviteCopied(true);setTimeout(()=>setInviteCopied(false),1800)
 }
 function leaveRoom(){localStorage.removeItem(storeKey(code));window.location.href='/'}
 return <div className="app-shell"><div className="stars"/><div className="moon-bg"/><header className="topbar"><a href="/" className="brand"><span className="brand-mark">✳</span> ТАЙНЫЙ САНТА 2026</a><span className="season">НОВЫЙ ГОД • 2026</span></header>
 <main className="container">
 {page==='home'&&<><section className="hero"><div className="hero-copy"><div className="eyebrow"><Sparkles size={13}/> THE MOST MAGICAL TIME</div><h1>Тайный<br/>Санта</h1><p>Один подарок. Одно маленькое чудо.<br/>И целая история новогоднего волшебства.</p><span className="hero-foot">✧ LET THE MAGIC BEGIN ✧</span></div><div className="sleigh">🛷</div><div className="hero-star">✦</div></section><div className="section-heading"><div><div className="eyebrow">YOUR NEW YEAR PARTY</div><h2>Начнём игру?</h2></div><div className="round-icon"><Gift/></div></div><section className="glass form-card"><div className="card-title"><WandSparkles/> Создать новую комнату</div><label>Название игры<input value={roomName} onChange={e=>setRoomName(e.target.value)} placeholder="Например, Новый год в офисе"/></label><div className="two-col"><label>Твоё имя<input value={hostName} onChange={e=>setHostName(e.target.value)} placeholder="Как тебя зовут?"/></label><label>Бюджет подарка, ₽<input type="number" min="1" value={budget} onChange={e=>setBudget(e.target.value)}/></label></div><label>Дата обмена подарками<input type="date" value={eventDate} onChange={e=>setEventDate(e.target.value)}/></label><button className="btn primary full" onClick={createRoom} disabled={busy}>Создать комнату <ArrowRight size={17}/></button><p className="hint">После создания ты получишь ссылку-приглашение для друзей.</p></section><div className="join-prompt"><span>Уже пригласили в игру?</span><a href="#join" onClick={e=>{e.preventDefault();const c=prompt('Введи код комнаты из ссылки');if(c)window.location.href=`/r/${c.toUpperCase().replace(/[^A-Z0-9]/g,'')}`}}>Присоединиться по коду ↗</a></div></>}
 {page==='join'&&room&&<section className="glass form-card narrow"><div className="eyebrow">YOU ARE INVITED ✦</div><h2>{room.name}</h2><p className="muted">Бюджет подарка: <b>{fmt(room.budget)} ₽</b></p>{room.event_date&&<p className="muted">Обмен подарками: {new Date(room.event_date+'T12:00:00').toLocaleDateString('ru-RU')}</p>}<label>Твоё имя<input value={joinName} onChange={e=>setJoinName(e.target.value)} placeholder="Введи имя для игры"/></label><button className="btn primary full" onClick={joinRoom} disabled={busy||room.status!=='open'}>{room.status==='open'?'Присоединиться к игре':'Приём участников закрыт'} <ArrowRight size={17}/></button><p className="hint">Твоё имя увидят участники комнаты. Результат жеребьёвки останется секретным.</p></section>}
 {page==='host'&&room&&<><div className="section-heading"><div><div className="eyebrow">HOST ROOM</div><h2>{room.name}</h2></div><span className="status">{room.status==='open'?'Набор участников':'Жеребьёвка проведена'}</span></div><section className="glass form-card"><div className="stat-grid"><div><span>БЮДЖЕТ</span><b>{fmt(room.budget)} ₽</b></div><div><span>УЧАСТНИКИ</span><b>{people.length}</b></div><div><span>ДАТА</span><b>{room.event_date?new Date(room.event_date+'T12:00:00').toLocaleDateString('ru-RU'):'—'}</b></div></div><div className="card-title"><Users/> Ссылка-приглашение</div><div className="invite-box"><span>{inviteUrl}</span><button className="icon-btn" onClick={copyInvite}><Copy size={17}/></button></div><button className="btn secondary full" onClick={copyInvite}><Link2 size={16}/>{inviteCopied?'Ссылка скопирована':'Скопировать ссылку'}</button><div className="card-title spaced"><Users/> Участники ({people.length})</div>{people.map(p=><div className="person-row" key={p.id}><span className="avatar">{p.name.slice(0,1).toUpperCase()}</span><b>{p.name}</b><span className="joined">В игре</span></div>)}{people.length===0&&<p className="hint">Пока никто не присоединился. Отправь ссылку друзьям!</p>}{room.status==='open'&&<button className="btn primary full" disabled={busy||people.length<3} onClick={startDraw}>Провести тайную жеребьёвку <Sparkles size={16}/></button>}{people.length<3&&room.status==='open'&&<p className="hint">Для старта нужно минимум 3 участника.</p>}</section></>}
 {page==='member'&&room&&<><div className="section-heading"><div><div className="eyebrow">YOUR SECRET SPACE</div><h2>{room.name}</h2></div><span className="status">{room.status==='open'?'Игра готовится':'Игра началась'}</span></div><section className="glass form-card"><div className="budget-banner"><Moon/><div><span>БЮДЖЕТ ПОДАРКА</span><b>{fmt(room.budget)} ₽</b></div></div><div className="card-title"><Gift/> Мой виш-лист</div><p className="hint">Добавь идеи подарков и ссылки на товары — твой Тайный Санта сможет их увидеть.</p>{wishlist.map((w,i)=><div className="wish-row" key={i}><div><b>{w.title}</b>{w.url&&<a href={w.url} target="_blank" rel="noreferrer">Открыть ссылку ↗</a>}</div><button className="icon-btn" onClick={()=>setWishlist(v=>v.filter((_,j)=>i!==j))}><X size={16}/></button></div>)}<label>Что бы ты хотел(а) получить?<input value={wishTitle} onChange={e=>setWishTitle(e.target.value)} placeholder="Например, уютный плед"/></label><label>Ссылка на подарок (необязательно)<input value={wishUrl} onChange={e=>setWishUrl(e.target.value)} placeholder="https://..."/></label><button className="btn secondary full" onClick={addWish}><Plus size={16}/> Добавить пожелание</button><button className="btn primary full" onClick={saveWishes} disabled={busy}>Сохранить виш-лист</button></section>{room.status==='started'&&<section className="glass reveal-card"><div className="eyebrow">✦ YOUR SECRET MISSION ✦</div><h2>Узнай, кому ты даришь подарок</h2>{!reveal?<><p>Твой получатель уже ждёт маленькое чудо. Нажми, чтобы открыть имя.</p><button className="btn primary full" onClick={revealMyPerson} disabled={busy}><LockKeyhole size={17}/> Открыть моё имя</button></>:<div className="reveal-result"><div className="gift-big">🎁</div><span>ТВОЙ ПОЛУЧАТЕЛЬ</span><h2>{reveal.name}</h2><p>Сделай этот праздник особенным!</p><div className="reveal-wishes">{(reveal.wishlist||[]).map((w:any,i:number)=><div key={i}>{w.title} {w.url&&<a href={w.url} target="_blank" rel="noreferrer">↗</a>}</div>)}</div></div>}</section>}</>}
 {error&&<div className="notice" role="status">{error}</div>}
 {busy&&<div className="loading">Секундочку, добавляем немного волшебства…</div>}
 {page!=='home'&&<button className="text-button" onClick={leaveRoom}>Выйти из этой комнаты</button>}
 <footer><div>✧ ✦ ✧</div><p>Пусть каждый подарок будет выбран с душой.</p><small>MADE WITH NEW YEAR MAGIC</small></footer>
 </main></div>
}
