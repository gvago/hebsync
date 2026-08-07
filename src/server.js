import { createApp } from "./app.js";
const port=Number(process.env.PORT)||7000;
createApp().listen(port,"0.0.0.0",()=>console.log(JSON.stringify({event:"listening",port})));
