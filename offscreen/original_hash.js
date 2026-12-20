// Bound memory for large originals without running the incremental hash on a page's UI thread.
importScripts('../lib/cloud_yandex.js');
self.onmessage=async({data:file})=>{
  try{self.postMessage({hash:await MediaLatchCloudYandex.sha256(file)});}
  catch{self.postMessage({error:'POST_ORIGINAL_UNVERIFIED'});}
};
