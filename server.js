require("dotenv").config();
const express = require("express");
const Database = require("better-sqlite3");
const crypto = require("crypto");
const { MercadoPagoConfig, Payment } = require("mercadopago");

const app = express();
app.use(express.json());
app.use(express.urlencoded({extended:true}));
app.use(express.static("public"));

const required = ["BASE_URL","ADMIN_USER","ADMIN_PASSWORD","SESSION_SECRET","MP_ACCESS_TOKEN","DEVICE_ID","DEVICE_SECRET"];
for (const k of required) if (!process.env[k]) console.warn(`ATENÇÃO: variável ${k} não configurada`);
const db = new Database("ws-pix.sqlite");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS payments (
 id TEXT PRIMARY KEY, mp_id TEXT UNIQUE, amount REAL NOT NULL, status TEXT NOT NULL,
 external_reference TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, paid_at TEXT, processed INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS commands (
 id TEXT PRIMARY KEY, payment_id TEXT UNIQUE NOT NULL, device_id TEXT NOT NULL,
 pulse_count INTEGER NOT NULL, pulse_ms INTEGER NOT NULL, gap_ms INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, acknowledged_at TEXT
);
`);
function setting(k, fallback) {
 const row=db.prepare("SELECT value FROM settings WHERE key=?").get(k);
 return row ? row.value : String(fallback);
}
function setSetting(k,v) { db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k,String(v)); }
for (const [k,v] of Object.entries({
 amount:process.env.PIX_AMOUNT||"3.00", pulse_count:process.env.PULSE_COUNT||"3",
 pulse_ms:process.env.PULSE_MS||"100", gap_ms:process.env.PULSE_GAP_MS||"500"
})) if (!db.prepare("SELECT 1 FROM settings WHERE key=?").get(k)) setSetting(k,v);

const mp = new Payment(new MercadoPagoConfig({accessToken:process.env.MP_ACCESS_TOKEN||"NOT_CONFIGURED"}));
const sessions = new Map();
const token = () => crypto.randomBytes(32).toString("hex");
const now = () => new Date().toISOString();
const safeEq = (a,b) => {
 const x=Buffer.from(String(a||"")), y=Buffer.from(String(b||""));
 return x.length===y.length && crypto.timingSafeEqual(x,y);
};
function auth(req,res,next) {
 const sid=(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("ws_sid="))?.slice(7);
 const s=sessions.get(sid);
 if (!s || s.expires<Date.now()) return res.status(401).json({error:"Não autenticado"});
 next();
}
function deviceAuth(req,res,next) {
 if (!safeEq(req.headers["x-device-id"],process.env.DEVICE_ID) ||
     !safeEq(req.headers["x-device-secret"],process.env.DEVICE_SECRET))
   return res.status(401).json({error:"Dispositivo não autorizado"});
 next();
}
const admin = express.Router();
admin.post("/login",(req,res)=>{
 const {user,password}=req.body||{};
 if (!safeEq(user,process.env.ADMIN_USER)||!safeEq(password,process.env.ADMIN_PASSWORD))
   return res.status(401).json({error:"Usuário ou senha incorretos"});
 const sid=token(); sessions.set(sid,{expires:Date.now()+12*60*60*1000});
 res.setHeader("Set-Cookie",`ws_sid=${sid}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200`);
 res.json({ok:true});
});
admin.post("/logout",auth,(req,res)=>{
 const sid=(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith("ws_sid="))?.slice(7);
 sessions.delete(sid); res.setHeader("Set-Cookie","ws_sid=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"); res.json({ok:true});
});
admin.get("/settings",auth,(req,res)=>res.json({
 amount:setting("amount","3.00"),pulse_count:setting("pulse_count","3"),
 pulse_ms:setting("pulse_ms","100"),gap_ms:setting("gap_ms","500")
}));
admin.put("/settings",auth,(req,res)=>{
 const b=req.body||{};
 const amount=Number(b.amount), count=Number(b.pulse_count), pulse=Number(b.pulse_ms), gap=Number(b.gap_ms);
 if (!Number.isFinite(amount)||amount<=0||amount>500 || !Number.isInteger(count)||count<1||count>20 ||
     !Number.isInteger(pulse)||pulse<20||pulse>1000 || !Number.isInteger(gap)||gap<50||gap>5000)
   return res.status(400).json({error:"Confira valor e parâmetros de pulso"});
 setSetting("amount",amount.toFixed(2)); setSetting("pulse_count",count); setSetting("pulse_ms",pulse); setSetting("gap_ms",gap);
 res.json({ok:true});
});
admin.get("/summary",auth,(req,res)=>{
 const total=db.prepare("SELECT COALESCE(SUM(amount),0) total FROM payments WHERE status='approved'").get().total;
 const payments=db.prepare("SELECT id,amount,status,created_at,paid_at FROM payments ORDER BY created_at DESC LIMIT 50").all();
 const pending=db.prepare("SELECT COUNT(*) n FROM commands WHERE status='pending'").get().n;
 res.json({total,pending,payments});
});
app.use("/api/admin",admin);

// Página pública do cliente: QR impresso aponta para BASE_URL/pagar?equip=chafariz-01
app.get("/pagar",(req,res)=>res.sendFile(require("path").join(__dirname,"public","pay.html")));
app.post("/api/public/create-payment",async(req,res)=>{
 try {
   const device=String(req.body.device_id||"");
   if (device!==process.env.DEVICE_ID) return res.status(400).json({error:"Equipamento inválido"});
   const amount=Number(setting("amount","3.00"));
   const external_reference=`${device}-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`;
   const result=await mp.create({body:{
     transaction_amount:amount,
     description:`Liberação de água - ${device}`,
     payment_method_id:"pix",
     external_reference,
     notification_url:`${process.env.BASE_URL}/api/mercadopago/webhook`,
     payer:{email:"cliente@exemplo.com"}
   }});
   const tx=result.point_of_interaction?.transaction_data;
   if (!tx?.qr_code) throw new Error("Mercado Pago não retornou o código Pix");
   db.prepare(`INSERT INTO payments(id,mp_id,amount,status,external_reference,created_at)
     VALUES(?,?,?,?,?,?)`).run(crypto.randomUUID(),String(result.id),amount,result.status,external_reference,now());
   res.json({payment_id:String(result.id),amount,qr_code:tx.qr_code,qr_code_base64:tx.qr_code_base64,ticket_url:tx.ticket_url});
 } catch(e) { console.error("create-payment",e); res.status(500).json({error:"Não foi possível criar a cobrança Pix"}); }
});

// Webhook: trata a notificação como aviso e consulta o pagamento diretamente na API antes de confiar.
app.post("/api/mercadopago/webhook",async(req,res)=>{
 res.sendStatus(200);
 try {
   const paymentId=req.query["data.id"]||req.body?.data?.id;
   if (!paymentId) return;
   const p=await mp.get({id:String(paymentId)});
   if (p.status!=="approved") return;
   const row=db.prepare("SELECT * FROM payments WHERE mp_id=?").get(String(p.id));
   if (!row || Number(p.transaction_amount)!==Number(row.amount) || p.external_reference!==row.external_reference) return;
   const transaction=db.transaction(()=>{
     db.prepare("UPDATE payments SET status='approved',paid_at=? WHERE mp_id=?").run(now(),String(p.id));
     const existing=db.prepare("SELECT id FROM commands WHERE payment_id=?").get(row.id);
     if (!existing) db.prepare(`INSERT INTO commands(id,payment_id,device_id,pulse_count,pulse_ms,gap_ms,created_at)
       VALUES(?,?,?,?,?,?,?)`).run(crypto.randomUUID(),row.id,process.env.DEVICE_ID,
       Number(setting("pulse_count",3)),Number(setting("pulse_ms",100)),Number(setting("gap_ms",500)),now());
   });
   transaction();
 } catch(e) { console.error("webhook",e); }
});

// Polling de contingência: ESP32 consulta esta rota a cada 5 segundos.
app.get("/api/device/next",deviceAuth,(req,res)=>{
 const row=db.prepare("SELECT * FROM commands WHERE device_id=? AND status='pending' ORDER BY created_at LIMIT 1").get(process.env.DEVICE_ID);
 if (!row) return res.json({command:null});
 db.prepare("UPDATE commands SET status='sent' WHERE id=? AND status='pending'").run(row.id);
 res.json({command:{id:row.id,pulse_count:row.pulse_count,pulse_ms:row.pulse_ms,gap_ms:row.gap_ms}});
});
app.post("/api/device/ack",deviceAuth,(req,res)=>{
 const id=String(req.body?.command_id||"");
 const result=db.prepare("UPDATE commands SET status='done',acknowledged_at=? WHERE id=? AND status IN ('sent','pending')").run(now(),id);
 if (!result.changes) return res.status(404).json({error:"Comando não encontrado"});
 res.json({ok:true});
});
app.get("/health",(req,res)=>res.json({ok:true,service:"WS PIX CONTROL"}));

const port=Number(process.env.PORT||3000);
app.listen(port,()=>console.log(`WS PIX CONTROL rodando na porta ${port}`));
