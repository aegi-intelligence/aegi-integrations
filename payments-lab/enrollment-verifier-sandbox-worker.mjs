// Private service scaffold. No synthetic authorization or live Stripe access.
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(url.pathname!=="/verify"||request.method!=="POST")return Response.json({error:"not found"},{status:404});
  // Until trusted contract, mandate and Stripe authorization adapters are provisioned,
  // no request may receive positive financial evidence.
  return Response.json({error:"trusted evidence adapters not provisioned",payment_authorized:false},{status:503,headers:{"Cache-Control":"no-store"}});
 }
};
