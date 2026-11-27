import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const TYPES=["items","product-categories","product-groups","brands","units","sizes","colours","raw-materials","finished-goods","warehouses","storage-locations","stock-reasons","suppliers","customers","transporters","job-workers","agents","bom","machines","work-centres","operations","processes","production-routes","quality-parameters","defect-types","employees","departments","designations","shifts","branches","accounts","tax-rates","payment-terms","cost-centres","expense-categories"];
const FIELDS=new Set(["code","name","description","parentCategory","phone","email","gstin","address","status","unit","category","hsn","gstRate","size","colour","branch","paymentTerms","creditLimit","symbol","decimalPrecision","contactName","joiningDate","department","designation","notes","rate","openingStock","reorderLevel","machineType","capacity","process","sequence","accountType","accountGroup","taxType","effectiveFrom","warehouse","categoryId","unitId","groupId","brandId","sizeId","colourId","itemId","warehouseId","departmentId","designationId","categoryName","unitName","groupName","brandName","sizeName","colourName","itemName","warehouseName","departmentName","designationName"]);
const DEPENDENCIES:Record<string,Record<string,string>>={
 "product-categories":{parentCategory:"product-categories"},\n "items":{categoryId:"product-categories",unitId:"units",groupId:"product-groups",brandId:"brands",sizeId:"sizes",colourId:"colours"},
 "raw-materials":{itemId:"items",categoryId:"product-categories",unitId:"units"},
 "finished-goods":{itemId:"items",categoryId:"product-categories",unitId:"units"},
 "storage-locations":{warehouseId:"warehouses"},
 "employees":{departmentId:"departments",designationId:"designations"}
};
async function validateDependencies(db:any,companyId:string,type:string,data:any){
 const refs=DEPENDENCIES[type]||{};
 for(const [field,master] of Object.entries(refs)){
  const id=String(data[field]||"").trim();if(!id)continue;
  const snap=await db.collection("companies").doc(companyId).collection("masters").doc(master).collection("records").doc(id).get();
  if(!snap.exists||snap.data()?.status==="Inactive")throw new Error("Selected "+master+" record is missing or inactive. Refresh the form and select an active record.");
 }
}
function services(){const raw=process.env.FIREBASE_SERVICE_ACCOUNT_JSON;if(!raw)throw new Error("Firebase Admin credentials are not configured.");if(!getApps().length)initializeApp({credential:cert(JSON.parse(raw))});return{auth:getAuth(),db:getFirestore()};}
function reply(res:any,status:number,data:unknown){return res.status(status).setHeader("Cache-Control","no-store").json(data);}
function payload(input:any){const out:Record<string,unknown>={};for(const [k,v] of Object.entries(input||{})){if(FIELDS.has(k)&&(typeof v==="string"||typeof v==="number"||typeof v==="boolean"))out[k]=typeof v==="string"?v.trim().slice(0,2000):v;}return out;}
export default async function handler(req:any,res:any){
 res.setHeader("Cache-Control","no-store");if(req.method==="OPTIONS")return res.status(204).end();if(!["GET","POST","PATCH","DELETE"].includes(req.method))return reply(res,405,{error:"Method not allowed"});
 try{
  const resource=String(req.query?.resource||"masters");if(resource==="health"){const {db}=services();await db.collection("companies").limit(1).get();return reply(res,200,{status:"ok",service:"KRATIKA FASHION GROUP ERP API",database:"connected"});}
  const {auth,db}=services();const h=String(req.headers.authorization||"");if(!h.startsWith("Bearer "))return reply(res,401,{error:"Please sign in again."});
  const decoded=await auth.verifyIdToken(h.slice(7));const user=await db.collection("users").doc(decoded.uid).get();const profile=user.data()||{};
  if(!user.exists||profile.role!=="super_admin"||profile.active!==true)return reply(res,403,{error:"Active Super Admin profile is required."});
  if(resource==="companies"){const snap=await db.collection("companies").where("active","==",true).get();return reply(res,200,{companies:snap.docs.map(d=>({id:d.id,...d.data()}))});}
  if(resource==="inventory"){
   const inventoryCompanyId=String(req.query?.companyId||req.body?.companyId||"");if(!/^[a-zA-Z0-9_-]{2,100}$/.test(inventoryCompanyId))return reply(res,400,{error:"Select a valid company."});const inventoryCompany=await db.collection("companies").doc(inventoryCompanyId).get();if(!inventoryCompany.exists||inventoryCompany.data()?.active!==true)return reply(res,404,{error:"Company not found or inactive."});
   const ledger=db.collection("companies").doc(inventoryCompanyId).collection("inventoryTransactions");
   if(req.method==="GET"){const snap=await ledger.orderBy("createdAt","desc").limit(500).get();const rows:any[]=snap.docs.map(d=>({id:d.id,...d.data()}));
    const balances=new Map<string,any>();
    for(const row of rows){
     const key=[row.itemCode,row.warehouse,row.unit].join("::");
     const current=balances.get(key)||{itemCode:row.itemCode,itemName:row.itemName,warehouse:row.warehouse,unit:row.unit,onHand:0};
     const qty=Number(row.quantity||0);
     current.onHand+=row.movement==="IN"?qty:row.movement==="OUT"?-qty:row.movement==="ADJUSTMENT"?(row.adjustmentDirection==="OUT"?-qty:qty):0;
     balances.set(key,current);
    }
    return reply(res,200,{transactions:rows,balances:[...balances.values()].sort((a,b)=>a.itemCode.localeCompare(b.itemCode))});}
   if(req.method!=="POST")return reply(res,405,{error:"Inventory entries are append-only. Only GET and POST are allowed."});
   const b=req.body||{};const itemCode=String(b.itemCode||"").trim().slice(0,80);const itemName=String(b.itemName||"").trim().slice(0,200);const warehouse=String(b.warehouse||"").trim().slice(0,150);const movement=String(b.movement||"");const adjustmentDirection=String(b.adjustmentDirection||"IN");const quantity=Number(b.quantity);const unit=String(b.unit||"").trim().slice(0,30);const reference=String(b.reference||"").trim().slice(0,100);const notes=String(b.notes||"").trim().slice(0,1000);
   if(!itemCode||!itemName||!warehouse||!unit||!Number.isFinite(quantity)||quantity<=0||!Number.isSafeInteger(Math.round(quantity*1000))||!(["IN","OUT","ADJUSTMENT"].includes(movement))||(movement==="ADJUSTMENT"&&!(["IN","OUT"].includes(adjustmentDirection))))return reply(res,400,{error:"Enter item, warehouse, unit, a positive quantity and valid movement type."});
   const ref=ledger.doc();await ref.set({itemCode,itemName,warehouse,movement,adjustmentDirection:movement==="ADJUSTMENT"?adjustmentDirection:null,quantity,unit,reference,notes,createdAt:FieldValue.serverTimestamp(),createdBy:decoded.uid});return reply(res,201,{success:true,id:ref.id});
  }
  if(resource!=="masters")return reply(res,404,{error:"Unknown API resource."});
  const companyId=String(req.query?.companyId||req.body?.companyId||"");const type=String(req.query?.type||req.body?.type||"");
  if(!/^[a-zA-Z0-9_-]{2,100}$/.test(companyId)||!TYPES.includes(type))return reply(res,400,{error:"Select a valid company and master."});
  const company=await db.collection("companies").doc(companyId).get();if(!company.exists||company.data()?.active!==true)return reply(res,404,{error:"Company not found or inactive."});
  const records=db.collection("companies").doc(companyId).collection("masters").doc(type).collection("records");
  if(req.method==="GET"){const snap=await records.limit(500).get();const rows=snap.docs.map(d=>({id:d.id,...d.data()})).sort((a:any,b:any)=>String(b.updatedAt?.toDate?.()||"").localeCompare(String(a.updatedAt?.toDate?.()||"")));return reply(res,200,{records:rows});}
  if(req.method==="POST"){const data=payload(req.body);try{await validateDependencies(db,companyId,type,data);}catch(e:any){return reply(res,400,{error:e.message});}if(!String(data.code||"").trim()||!String(data.name||"").trim())return reply(res,400,{error:"Code and Name are required."});const dupe=await records.where("code","==",data.code).limit(1).get();if(!dupe.empty)return reply(res,409,{error:"This code already exists."});const ref=records.doc();await ref.set({...data,status:data.status||"Active",createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,updatedBy:decoded.uid});return reply(res,201,{record:{id:ref.id,...data}});}
  const id=String(req.query?.id||req.body?.id||"");if(!/^[a-zA-Z0-9_-]{10,100}$/.test(id))return reply(res,400,{error:"Invalid record ID."});const ref=records.doc(id);const old=await ref.get();if(!old.exists)return reply(res,404,{error:"Record not found."});
  if(req.method==="DELETE"){
   const dependents=Object.entries(DEPENDENCIES).filter(([child,refs])=>Object.entries(refs).some(([field,parent])=>parent===type));
   for(const [child,refs] of dependents){for(const [field,parent] of Object.entries(refs)){if(parent!==type)continue;const used=await db.collection("companies").doc(companyId).collection("masters").doc(child).collection("records").where(field,"==",id).limit(1).get();if(!used.empty)return reply(res,409,{error:"This master is linked to "+child+" records. Remove or change those links before deleting it."});}}
   await ref.delete();return reply(res,200,{success:true});}
  const changes=payload(req.body);try{await validateDependencies(db,companyId,type,{...old.data(),...changes});}catch(e:any){return reply(res,400,{error:e.message});}if(changes.code!==undefined&&changes.code!==old.data()?.code){const dupe=await records.where("code","==",changes.code).limit(1).get();if(!dupe.empty)return reply(res,409,{error:"This code already exists."});}if(changes.code!==undefined&&!String(changes.code).trim()||changes.name!==undefined&&!String(changes.name).trim())return reply(res,400,{error:"Code and Name cannot be blank."});
  await ref.update({...changes,updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid});return reply(res,200,{success:true});
 }catch(e:any){console.error("ERP API failure",e);const expired=e?.code==="auth/id-token-expired";return reply(res,500,{error:expired?"Session expired. Sign in again.":"ERP API failed. Verify Firebase Admin configuration and try again."});}
}