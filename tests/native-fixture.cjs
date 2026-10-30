const http=require('http');
const chunk=text=>'data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\n';
http.createServer((req,res)=>{if(req.url==='/failure'){res.writeHead(401);res.end('Synthetic invalid key');return;}res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(chunk('Native '));setTimeout(()=>res.end(chunk('streaming works')+'data: [DONE]\n\n'),300);}).listen(17843,'127.0.0.1');
