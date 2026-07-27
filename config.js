// MAGPMS CLOUD — Supabase config
const SUPABASE_URL = "https://vpakcpketkuuwmnmritg.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_dWTbItoNrx0zaAFXlHXzKA_Zp_kk2a9";

async function rpc(fn, params){
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`,{
    method:'POST',
    headers:{
      'Content-Type':'application/json',
      'apikey':SUPABASE_ANON_KEY,
      'Authorization':`Bearer ${SUPABASE_ANON_KEY}`
    },
    body:JSON.stringify(params||{})
  });
  // PostgREST signals failure with the HTTP status. Without this check a 400
  // or 401 resolves like a success and the caller renders an error object as
  // if it were data.
  const body = await res.json().catch(() => null);
  if(!res.ok){
    const err = new Error(
      (body && (body.message || body.error || body.hint)) || `HTTP ${res.status}`);
    err.name = 'RpcError';
    err.fn = fn;
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}
