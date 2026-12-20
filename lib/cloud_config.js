// PUBLIC application identifiers of the cloud integrations (docs/CLOUD.md). Public client IDs only: no client secret, token or key belongs here.
// Empty values keep the cloud destinations in the honest "not configured" state. Set them with `node tools/configure_cloud.mjs`.
// Native Google identity uses manifest.oauth2; a separate Web application client can open a browser OAuth window without Chrome's GAIA service.
(function(root){
  root.MediaLatchCloudConfig=Object.freeze({
    googleWebClientIds:{"jcljdenajilhjdmldnjplmkkldiobndb":"480536575108-mc8g6aco8scujluoe7jn3ntj4qli35a1.apps.googleusercontent.com","dnadlhhdmejebgmmmhpgghogkmhokffn":"480536575108-mc8g6aco8scujluoe7jn3ntj4qli35a1.apps.googleusercontent.com","cimghidldpjhhhngdhigddjfpcofhbmh":"754613533056-m34j4qm8k0gqokcoatoojfb7kqi4kb19.apps.googleusercontent.com","fbghapnfbpobdhliohioiejjdcnkkjlm":"480536575108-mc8g6aco8scujluoe7jn3ntj4qli35a1.apps.googleusercontent.com"},
    googleWebClientId:'',
    yandexClientId:'5eace1ed21dd4f98bae5a3fec9662ed0'
  });
})(globalThis);
