import { createApp } from "./app.js";
const port=Number(process.env.PORT)||7000,app=createApp();
app.listen(port,"0.0.0.0",()=>console.log(JSON.stringify({event:"listening",port})));
for(const signal of ["SIGTERM","SIGINT"])process.once(signal,async()=>{await app.locals.stats.flush().catch(()=>{});process.exit(0);}); // keep today's counts across deploys
