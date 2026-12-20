// MEGA wire responses for the real bundled SDK: encrypted attributes/keys are echoed, never replaced by fake files.
import assert from 'node:assert/strict';
export function megaServer(account = 'abcdefghijk') {
  const s = { nodes: [{h:'rootnode',t:2}], uploads: new Map(), commands: [], reverse: false, deleted: 0 };
  let seq = 0;
  s.fetch = async (url, init) => {
    const u = new URL(url);
    if (u.pathname === '/cs') {
      const answer = JSON.parse(init.body).map(q => {
        s.commands.push(q);
        if (q.a === 'ug') return {u:account,email:'owner@example.test'};
        if (q.a === 'f') return {ok:[],f:s.reverse ? [...s.nodes].reverse() : s.nodes};
        if (q.a === 'u') {
          const id = String(++seq); s.uploads.set(id, {size:q.s,sent:0,chunks:[],handle:new Uint8Array(27).fill(seq)});
          return {p:'https://s1.userstorage.mega.co.nz/upload/'+id};
        }
        if (q.a === 'p') {
          const n = q.n[0], upload = n.t ? null : [...s.uploads.values()].find(x => Buffer.from(x.handle).toString('base64url') === n.h);
          assert(n.t || upload?.sent === upload?.size, 'encrypted bytes precede file attachment');
          const node = {h:'node'+String(++seq).padStart(4,'0'),p:q.t,t:n.t,a:n.a,k:account+':'+n.k,ts:seq,...(n.t ? {} : {s:upload.size})};
          s.nodes.push(node); return {f:[node]};
        }
        throw Error('Unexpected MEGA command '+q.a);
      });
      return new Response(JSON.stringify(answer), {headers:{'content-type':'application/json'}});
    }
    const [, , id, offset] = u.pathname.split('/'), upload = s.uploads.get(id);
    assert(upload && Number(offset) === upload.sent, 'chunk offset preserves exact byte order');
    upload.sent += init.body.byteLength; upload.chunks.push(Buffer.from(init.body));
    return new Response(upload.sent === upload.size ? upload.handle : new Uint8Array());
  };
  return s;
}
