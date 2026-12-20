const CHANNEL=/^vk:-[1-9][0-9]{0,14}$/;
// Public clients listed by VKHost. VK controls their availability; the catalogue is bundled, never fetched at sign-in.
export const VK_OAUTH_APPS=Object.freeze([
  {id:'sferum',clientId:'7556576',expiry:'noExpiry'},
  {id:'web',clientId:'6287487',expiry:'oneDay'},
].map(app=>Object.freeze(app)));
export function vkChannels(value){
  return Array.isArray(value)?value.filter(c=>c&&CHANNEL.test(c.id)&&typeof c.label==='string').map(c=>({id:c.id,platform:'vk',label:c.label.slice(0,128),username:typeof c.username==='string'&&/^[\w.]{1,64}$/.test(c.username)?c.username:'',photo:vkPhoto(c.photo)})):[];
}
export function vkPhoto(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&['userapi.com','vkuserphoto.ru'].some(d=>u.hostname===d||u.hostname.endsWith('.'+d))?u.href:'';}catch{return '';}}
export const cleanVK=v=>({state:['connected','connecting'].includes(v?.state)?v.state:'disconnected',label:typeof v?.label==='string'?v.label.slice(0,128):'',channels:vkChannels(v?.channels),pins:Array.isArray(v?.pins)?[...new Set(v.pins.filter(id=>typeof id==='string'&&CHANNEL.test(id)))].slice(0,20):[],connectionId:/^vk:[a-f0-9-]{36}$/.test(v?.connectionId || '')?v.connectionId:'',error:/^VK_[A-Z_]+$|^STORAGE_[A-Z_]+$/.test(v?.error || '')?v.error:'',redirectUri:typeof v?.redirectUri==='string'&&/^https:\/\/[a-p]{32}\.chromiumapp\.org\/vk$/.test(v.redirectUri)?v.redirectUri:''});
