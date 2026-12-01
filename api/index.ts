import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
type ValidationResult = { valid: true; value: Record<string, any> } | { valid: false; errors: string[] };
const validationText = (value: unknown, max = 2000) => String(value ?? "").trim().slice(0, max);
function normalizeDateOnly(value: unknown): string {
 if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0,10);
 if (value && typeof value === "object") {
  const v = value as any;
  if (typeof v.toDate === "function") return normalizeDateOnly(v.toDate());
  if (Number.isFinite(Number(v.seconds ?? v._seconds))) return new Date(Number(v.seconds ?? v._seconds) * 1000).toISOString().slice(0,10);
 }
 const raw = String(value ?? "").trim();
 const iso = raw.match(/^(\d{4}-\d{2}-\d{2})(?:$|T)/);
 if (iso) return iso[1];
 const local = raw.match(/^(\d{1,2})[\\/-](\d{1,2})[\\/-](\d{4})$/);
 if (local) return local[1].length === 4 ? raw : local[3] + "-" + local[2].padStart(2,"0") + "-" + local[1].padStart(2,"0");
 return raw;
}
const validationPositive = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0;
function validateBusinessDocument(module: string, input: Record<string, any>): ValidationResult {
 const errors: string[] = [];
 const value = { ...input };
 const requiredByModule: Record<string, string[]> = {
  purchase: ["docNo", "supplierName"], sales: ["docNo", "customerName"],
  manufacturing: ["orderNo", "productCode", "productName"],
  "hr-attendance": ["entryNo", "employeeCode", "date"],
  "hr-leaves": ["requestNo", "employeeCode", "fromDate", "toDate"],
  payroll: ["payrollNo", "employeeCode", "employeeName", "period"],
  accounting: ["journalNo", "date", "description"], "general-invoice": ["docNo", "supplierName", "invoiceDate", "invoiceType", "supplierInvoiceNo"],
  "debit-note": ["debitNo", "debitDate", "supplierName", "supplierInvoiceDate"],
 };
 for (const field of requiredByModule[module] || []) if (!validationText(value[field])) errors.push(field + " is required.");
 for (const field of ["docNo", "orderNo", "entryNo", "requestNo", "payrollNo", "journalNo", "customerName", "supplierName", "employeeCode", "employeeName", "productCode", "productName", "location", "salesPersonName", "description", "notes", "reason"]) {
  if (value[field] !== undefined) value[field] = validationText(value[field], field === "notes" || field === "description" ? 2000 : 200);
 }
 if (module === "sales" && value.deliveryDate && value.orderDate && value.deliveryDate < value.orderDate) errors.push("Delivery date cannot be earlier than order date.");
 if (module === "hr-leaves" && value.fromDate && value.toDate && value.toDate < value.fromDate) errors.push("Leave end date cannot be earlier than start date.");
 if (module === "manufacturing" && !validationPositive(value.plannedQty)) errors.push("Planned quantity must be greater than zero.");
 if (module === "hr-leaves" && !validationPositive(value.days)) errors.push("Leave days must be greater than zero.");
 if (module === "payroll") {
  for (const field of ["basic", "hra", "allowance", "deduction"]) {
   const amount = Number(value[field] ?? 0);
   if (!Number.isFinite(amount) || amount < 0) errors.push(field + " must be a non-negative number.");
   value[field] = amount;
  }
  value.netPay = value.basic + value.hra + value.allowance - value.deduction;
  if (value.netPay < 0) errors.push("Payroll deductions cannot exceed earnings.");
 }
 if (Array.isArray(value.lines)) {
  value.lines = value.lines.map((line: any, index: number) => {
   const item = { ...line };
   if (module === "sales") {
    item.stylesNo = validationText(item.stylesNo || item.itemCode, 80);
    item.productDescription = validationText(item.productDescription || item.itemName, 200);
    item.sizeName = validationText(item.sizeName, 80);
    item.unitName = validationText(item.unitName || item.unit, 80);
    item.qty = Number(item.qty);
    if (!item.stylesNo || !item.productDescription || !item.sizeName || !item.unitName || !validationPositive(item.qty)) errors.push("Sales line " + (index + 1) + " needs style, description, size, unit and positive quantity.");
   } else if (module === "general-invoice") {
    item.styleNo=validationText(item.styleNo,100);item.productName=validationText(item.productName,200);item.description=validationText(item.description,500);item.unit=validationText(item.unit,50);item.qty=Number(item.qty);item.rate=Number(item.rate);item.gstRate=Number(item.gstRate??0);if(!item.styleNo||!item.productName||!item.description||!item.unit||!validationPositive(item.qty)||!Number.isFinite(item.rate)||item.rate<0||!Number.isFinite(item.gstRate)||item.gstRate<0||item.gstRate>100)errors.push("General Invoice line "+(index+1)+" has invalid style, product, description, quantity, UOM, rate or GST.");
   } else if (module === "purchase") {
    item.itemName = validationText(item.itemName, 200);
    item.qty = Number(item.qty); item.rate = Number(item.rate); item.gstRate = Number(item.gstRate ?? 0);
    if (!item.itemName || !validationPositive(item.qty) || !Number.isFinite(item.rate) || item.rate < 0 || !Number.isFinite(item.gstRate) || item.gstRate < 0 || item.gstRate > 100) errors.push("PO line " + (index + 1) + " has invalid order material, quantity, rate or GST.");
   } else if (module !== "accounting" && module !== "debit-note") {
    item.itemCode = validationText(item.itemCode, 80); item.itemName = validationText(item.itemName, 200);
    item.qty = Number(item.qty); item.rate = Number(item.rate); item.gstRate = Number(item.gstRate ?? 0);
    if (!item.itemCode || !item.itemName || !validationPositive(item.qty) || !Number.isFinite(item.rate) || item.rate < 0 || !Number.isFinite(item.gstRate) || item.gstRate < 0 || item.gstRate > 100) errors.push("Document line " + (index + 1) + " has invalid item, quantity, rate or GST.");
   }
   return item;
  });
 }
 return errors.length ? { valid: false, errors } : { valid: true, value };
}


const TYPES=["items","product-categories","product-groups","brands","units","sizes","colours","raw-materials","finished-goods","warehouses","storage-locations","stock-reasons","suppliers","customers","transporters","job-workers","agents","bom","machines","work-centres","operations","processes","production-routes","quality-parameters","defect-types","employees","departments","designations","shifts","branches","accounts","tax-rates","payment-terms","cost-centres","expense-categories","invoice-types","invoice-descriptions"];
const FIELDS=new Set(["code","name","description","parentCategory","phone","email","gstin","address","status","unit","category","hsn","gstRate","size","colour","branch","paymentTerms","creditLimit","symbol","decimalPrecision","contactName","joiningDate","department","designation","notes","rate","openingStock","reorderLevel","machineType","capacity","process","sequence","accountType","accountGroup","taxType","effectiveFrom","warehouse","categoryId","unitId","groupId","brandId","sizeId","colourId","itemId","warehouseId","departmentId","designationId","categoryName","unitName","groupName","brandName","sizeName","colourName","itemName","warehouseName","departmentName","designationName"]);
const DEPENDENCIES:Record<string,Record<string,string>>={
 "product-categories":{parentCategory:"product-categories"},
 "items":{categoryId:"product-categories",unitId:"units",groupId:"product-groups",brandId:"brands",sizeId:"sizes",colourId:"colours"},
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
function services(){const raw=process.env.FIREBASE_SERVICE_ACCOUNT_JSON;if(!raw)throw new Error("Firebase Admin credentials are not configured.");if(!getApps().length)initializeApp({credential:cert(JSON.parse(raw)),storageBucket:"kratika-fashion-group-erp.firebasestorage.app"});return{auth:getAuth(),db:getFirestore()};}
function reply(res:any,status:number,data:unknown){return res.status(status).setHeader("Cache-Control","no-store").json(data);}
function payload(input:any){const out:Record<string,unknown>={};for(const [k,v] of Object.entries(input||{})){if(FIELDS.has(k)&&(typeof v==="string"||typeof v==="number"||typeof v==="boolean"))out[k]=typeof v==="string"?v.trim().slice(0,2000):v;}return out;}
export default async function handler(req:any,res:any){
 res.setHeader("Cache-Control","no-store");if(req.method==="OPTIONS")return res.status(204).end();if(!["GET","POST","PATCH","DELETE"].includes(req.method))return reply(res,405,{error:"Method not allowed"});
 try{
  const resource=String(req.query?.resource||"masters");if(resource==="health"){const {db}=services();await db.collection("companies").limit(1).get();return reply(res,200,{status:"ok",service:"KRATIKA FASHION GROUP ERP API",database:"connected"});}
  const {auth,db}=services();const h=String(req.headers.authorization||"");if(!h.startsWith("Bearer "))return reply(res,401,{error:"Please sign in again."});
  let decoded:any;try{decoded=await auth.verifyIdToken(h.slice(7));}catch(tokenError:any){const code=String(tokenError?.code||"");if(["auth/id-token-expired","auth/invalid-id-token","auth/id-token-revoked","auth/argument-error"].includes(code))return reply(res,401,{error:"Your session has expired. Please sign in again."});throw tokenError;}const user=await db.collection("users").doc(decoded.uid).get();const profile=user.data()||{};const actorEmail=String(decoded.email||profile.email||"").trim().toLowerCase();
  if(!user.exists||profile.role!=="super_admin"||profile.active!==true)return reply(res,403,{error:"Active Super Admin profile is required."});
  if(resource==="product-photo"){
   if(req.method!=="POST")return reply(res,405,{error:"Photo upload supports POST only."});
   const companyId=String(req.body?.companyId||req.query?.companyId||"");if(!/^[a-zA-Z0-9_-]{2,100}$/.test(companyId))return reply(res,400,{error:"Select a valid company."});
   const company=await db.collection("companies").doc(companyId).get();if(!company.exists||company.data()?.active!==true)return reply(res,404,{error:"Company not found or inactive."});
   const contentType=String(req.body?.contentType||"");if(!/^image\/(jpeg|png|webp|gif)$/.test(contentType))return reply(res,400,{error:"Only JPG, PNG, WEBP or GIF photos are allowed."});
   const base64=String(req.body?.base64||"");if(!base64||base64.length>4*1024*1024)return reply(res,400,{error:"Photo must be 3 MB or smaller."});
   const buffer=Buffer.from(base64,"base64");if(!buffer.length||buffer.length>3*1024*1024)return reply(res,400,{error:"Photo must be 3 MB or smaller."});
   const publicKey=String(process.env.IMAGEKIT_PUBLIC_KEY||"").trim();
   const privateKey=String(process.env.IMAGEKIT_PRIVATE_KEY||"").trim();
   const endpoint=String(process.env.IMAGEKIT_URL_ENDPOINT||"").trim().replace(/\/$/,"");
   if(!publicKey||!privateKey||!endpoint)return reply(res,500,{error:"ImageKit is not configured. Check the three IMAGEKIT environment variables in Vercel."});
   const ext=contentType==="image/jpeg"?"jpg":contentType.split("/")[1];
   const rawName=String(req.body?.fileName||"photo").replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,80);
   const baseName=rawName.replace(/\.[^.]+$/,"")||"photo";
   const fileName=baseName+"."+ext;
   const form=new FormData();
   form.append("file",new Blob([buffer],{type:contentType}),fileName);
   form.append("fileName",fileName);
   form.append("folder","/companies/"+companyId+"/product-photos");
   form.append("useUniqueFileName","true");
   form.append("isPrivateFile","false");
   const upload=await fetch("https://upload.imagekit.io/api/v1/files/upload",{
    method:"POST",
    headers:{Authorization:"Basic "+Buffer.from(privateKey+":").toString("base64")},
    body:form
   });
   const uploadData:any=await upload.json().catch(()=>({}));
   if(!upload.ok||!uploadData.url){
    console.error("ImageKit upload failed",{status:upload.status,message:uploadData.message||uploadData.help||"Unknown ImageKit error"});
    return reply(res,502,{error:"ImageKit photo upload failed: "+String(uploadData.message||"Please verify the ImageKit API keys and try again.").slice(0,300)});
   }
   if(!String(uploadData.url).startsWith(endpoint+"/")&&!String(uploadData.url).startsWith(endpoint+"?"))return reply(res,502,{error:"ImageKit returned an unexpected photo URL. Check IMAGEKIT_URL_ENDPOINT."});
   return reply(res,201,{success:true,url:uploadData.url,fileName:uploadData.name||fileName,storagePath:uploadData.filePath||"",fileId:uploadData.fileId||""});
  }
  if(resource==="companies"){const snap=await db.collection("companies").get();const companies=snap.docs.map(d=>({id:d.id,...d.data()})).filter((c:any)=>c.active!==false).sort((a:any,b:any)=>String(a.name||a.id).localeCompare(String(b.name||b.id),"en",{sensitivity:"base"}));return reply(res,200,{companies});}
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
   const ref=ledger.doc();await ref.set({itemCode,itemName,warehouse,movement,adjustmentDirection:movement==="ADJUSTMENT"?adjustmentDirection:null,quantity,unit,reference,notes,createdAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail});return reply(res,201,{success:true,id:ref.id});
  }

  const companyPath=(companyId:string)=>db.collection("companies").doc(companyId);
  if(resource==="settings"){
   const companyId=String(req.query?.companyId||req.body?.companyId||"");
   if(!/^[a-zA-Z0-9_-]{2,100}$/.test(companyId))return reply(res,400,{error:"Select a valid company."});
   const companyRef=companyPath(companyId);const companySnap=await companyRef.get();
   if(!companySnap.exists||companySnap.data()?.active!==true)return reply(res,404,{error:"Company not found or inactive."});
   const settingsRef=companyRef.collection("configuration").doc("general");
   if(req.method==="GET"){const settings=await settingsRef.get();return reply(res,200,{company:{id:companyId,...companySnap.data()},settings:settings.data()||{currency:"INR",financialYearStart:"04-01",timezone:"Asia/Kolkata"}});}
   if(req.method==="PATCH"){
    const b=req.body||{};const allowedCompany:any={name:b.name,address:b.address,gstin:b.gstin,phone:b.phone,email:b.email};
    const companyUpdate:any={};for(const [k,v] of Object.entries(allowedCompany))if(typeof v==="string")companyUpdate[k]=v.trim().slice(0,500);
    const settingUpdate:any={};for(const k of ["currency","financialYearStart","timezone","dateFormat","negativeStockAllowed"])if(b[k]!==undefined)settingUpdate[k]=b[k];
    if(Object.keys(companyUpdate).length)await companyRef.update(companyUpdate);
    if(Object.keys(settingUpdate).length)await settingsRef.set({...settingUpdate,updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid},{merge:true});
    return reply(res,200,{success:true});
   }
   return reply(res,405,{error:"Settings support GET and PATCH."});
  }
  const MODULES:any={
   purchase:{collection:"purchaseOrders",number:"docNo",party:"supplierName",dates:["orderDate","expectedDate"],statuses:["Draft","Approved","Received","Cancelled"],lines:true},
   sales:{collection:"salesOrders",number:"docNo",party:"customerName",dates:["orderDate","deliveryDate"],statuses:["Pending","Processing","Dispatch","Draft","Confirmed","Dispatched","Cancelled"],lines:true},
   manufacturing:{collection:"productionOrders",number:"orderNo",dates:["startDate","dueDate"],statuses:["Planned","In Progress","Completed","Cancelled"],lines:false},
   "hr-attendance":{collection:"attendance",number:"entryNo",dates:["date"],statuses:["Present","Absent","Half Day","Leave"],lines:false},
   "hr-leaves":{collection:"leaveRequests",number:"requestNo",dates:["fromDate","toDate"],statuses:["Pending","Approved","Rejected","Cancelled"],lines:false},
   payroll:{collection:"payrollRuns",number:"payrollNo",dates:["period"],statuses:["Draft","Approved","Paid","Cancelled"],lines:false},
   accounting:{collection:"journalEntries",number:"journalNo",dates:["date"],statuses:["Draft","Posted","Reversed"],lines:true},
   "general-invoice":{collection:"generalInvoices",number:"docNo",party:"supplierName",dates:["invoiceDate"],statuses:["Saved","Cancelled"],lines:true},
   "debit-note":{collection:"debitNotes",number:"debitNo",party:"supplierName",dates:["debitDate","supplierInvoiceDate"],statuses:["Saved","Cancelled"],lines:true}
  };
  if(resource==="documents"||resource==="reports"||resource==="history-reports"||resource==="purchase-register"||resource==="grn"||resource==="process-issue-grn"||resource==="issue-chalan"||resource==="process-issue"){
   const companyId=String(req.query?.companyId||req.body?.companyId||"");
   if(!/^[a-zA-Z0-9_-]{2,100}$/.test(companyId))return reply(res,400,{error:"Select a valid company."});
   const companyRef=companyPath(companyId);const companySnap=await companyRef.get();
   if(!companySnap.exists||companySnap.data()?.active!==true)return reply(res,404,{error:"Company not found or inactive."});
   const root=companyRef.collection("operations");
  const deleteOperationRecord=async(collection:any,id:string)=>{
   if(!/^[a-zA-Z0-9_-]{10,100}$/.test(id))return {status:400,body:{error:"Invalid record ID."}};
   const ref=collection.doc(id),snap=await ref.get();if(!snap.exists)return {status:404,body:{error:"Record not found."}};
   const current=snap.data()||{};if(current.deletedAt)return {status:409,body:{error:"Record is already archived."}};
   const mode=String(req.body?.mode||req.query?.mode||"soft");if(!["soft","permanent"].includes(mode))return {status:400,body:{error:"Delete mode must be soft or permanent."}};
   if(mode==="soft"){await ref.update({deletedAt:FieldValue.serverTimestamp(),deletedBy:decoded.uid,deleteMode:"soft",updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid});return {status:200,body:{success:true,mode:"soft"}};}
   const stock=await companyRef.collection("inventoryTransactions").where("sourceDocumentId","==",id).limit(1).get();
   if(!stock.empty)return {status:409,body:{error:"Permanent delete blocked: linked inventory ledger entries exist. Archive the record or reverse the stock transaction first."}};
   if(["grn","process-issue-grn","issue-chalan"].includes(resource))return {status:409,body:{error:"Permanent delete blocked for stock-impacting documents. Use Archive to preserve audit history."}};
   if(resource==="process-issue"){const linked=await root.doc("processIssueGrnData").collection("records").where("poRowId","==",id).limit(1).get();if(!linked.empty)return {status:409,body:{error:"Permanent delete blocked: Process Issue GRN is linked to this Process Issue."}};}
   await ref.delete();return {status:200,body:{success:true,mode:"permanent"}};
  };
  if(resource==="purchase-register"){
   if(req.method!=="GET")return reply(res,405,{error:"Purchase Register supports GET only."});
   const [poSnap,issueSnap]=await Promise.all([
    root.doc("poData").collection("records").orderBy("timestamp","desc").limit(1000).get(),
    root.doc("toBeIssueData").collection("records").orderBy("timestamp","desc").limit(1000).get()
   ]);
   const rows=(snap:any)=>snap.docs.map((d:any)=>({id:d.id,...d.data()}));
   return reply(res,200,{poData:rows(poSnap),toBeIssueData:rows(issueSnap)});
  }
  if(resource==="issue-chalan"){
   const issueCollection=root.doc("issueChalanData").collection("records");
   const [issueSnap,toIssueSnap,stockSnap]=await Promise.all([
    issueCollection.orderBy("createdAt","desc").limit(3000).get(),
    root.doc("toBeIssueData").collection("records").orderBy("timestamp","desc").limit(2000).get(),
    companyRef.collection("inventoryTransactions").orderBy("createdAt","desc").limit(2000).get()
   ]);
   const rows=(snap:any)=>snap.docs.map((d:any)=>({id:d.id,...d.data()}));
   const issues=rows(issueSnap).filter((x:any)=>!x.deletedAt),pendingRows=rows(toIssueSnap),stockRows=rows(stockSnap);
   const stockBalances=new Map<string,any>();
   for(const x of stockRows){const key=[String(x.itemName||"").trim().toLowerCase(),String(x.unit||"").trim().toLowerCase()].join("::");const r=stockBalances.get(key)||{itemName:x.itemName,unit:x.unit,onHand:0,itemCode:x.itemCode};r.onHand+=(x.movement==="IN"?1:x.movement==="OUT"?-1:x.movement==="ADJUSTMENT"?(x.adjustmentDirection==="OUT"?-1:1):0)*Number(x.quantity||0);stockBalances.set(key,r);}
   const rowsWithBalance=pendingRows.map((p:any)=>{const issued=issues.filter((x:any)=>x.toBeIssueRowId===p.id).reduce((n:number,x:any)=>n+Number(x.issueQty||0),0);return {...p,issuedQty:issued,pendingIssueQty:Math.max(0,Number(p.toBeIssueQty||0)-issued)};}).filter((p:any)=>p.pendingIssueQty>0);
   if(req.method==="DELETE"){const result=await deleteOperationRecord(issueCollection,String(req.query?.id||req.body?.id||""));return reply(res,result.status,result.body);}if(req.method==="GET")return reply(res,200,{pendingIssueData:rowsWithBalance,issueChalanRecords:issues,inventoryBalances:[...stockBalances.values()]});
   if(req.method!=="POST")return reply(res,405,{error:"Issue Chalan supports GET and POST only."});
   const b=req.body||{},poNo=validationText(b.poNo,100),supplierName=validationText(b.supplierName,200),challanDate=String(b.date||"");
   const details=Array.isArray(b.items)?b.items:[];
   if(!poNo||!supplierName||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(challanDate)||details.length<1||details.length>200)return reply(res,400,{error:"Date, PO No, supplier and at least one roll detail are required."});
   const normalized=details.map((x:any)=>({toBeIssueRowId:String(x.toBeIssueRowId||""),manualIssueQty:Number(x.manualIssueQty),rollNo:validationText(x.rollNo,100),unit:validationText(x.unit,30),qty:Number(x.qty),remarks:validationText(x.remarks,500),fold:validationText(x.fold,100)}));
   if(normalized.some((x:any)=>!/^[a-zA-Z0-9_-]{10,100}$/.test(x.toBeIssueRowId)||!x.rollNo||!x.unit||!Number.isFinite(x.qty)||x.qty<=0||!Number.isFinite(x.manualIssueQty)||x.manualIssueQty<=0))return reply(res,400,{error:"Each roll requires a valid PO material, manually entered Issue Qty, Roll No, Unit and positive Qty."});
   for(const id of new Set(normalized.map((x:any)=>x.toBeIssueRowId))){const group=normalized.filter((x:any)=>x.toBeIssueRowId===id);const declared=group[0].manualIssueQty;const rollTotal=group.reduce((n:number,x:any)=>n+x.qty,0);if(group.some((x:any)=>Math.abs(x.manualIssueQty-declared)>0.000001)||Math.abs(rollTotal-declared)>0.000001)return reply(res,400,{error:"Manual Issue Qty must match the total of its roll-wise quantities."});}
   const sequenceRef=root.doc("issueChalanSequence");let challanNo="";
   await db.runTransaction(async(tx:any)=>{
    const seq=await tx.get(sequenceRef);
    const poRefs=Array.from(new Set<string>(normalized.map((x:any)=>String(x.toBeIssueRowId)))).map((id:string)=>root.doc("toBeIssueData").collection("records").doc(id));
    const poSnaps=await Promise.all(poRefs.map((r:any)=>tx.get(r)));
    const existing=await tx.get(issueCollection);
    const poMap=new Map(poSnaps.map((snap:any)=>[snap.id,snap.exists?snap.data():null]));
    for(const id of new Set<string>(normalized.map((x:any)=>String(x.toBeIssueRowId)))){const p:any=poMap.get(id);if(!p||String(p.poNo||"")!==poNo||String(p.vendorName||"")!==supplierName)throw new Error("Selected PO material does not match this supplier / PO. Refresh and select again.");}
    const prior=existing.docs.map((d:any)=>d.data());
    for(const id of new Set(normalized.map((x:any)=>x.toBeIssueRowId))){const p:any=poMap.get(id);const issued=prior.filter((x:any)=>x.toBeIssueRowId===id).reduce((n:number,x:any)=>n+Number(x.issueQty||0),0);const group=normalized.filter((x:any)=>x.toBeIssueRowId===id);const requested=group[0].manualIssueQty;if(issued+requested>Number(p.toBeIssueQty||0)+0.000001)throw new Error("PO "+poNo+" / "+String(p.inputMaterial||"material")+" pending issue balance is "+Math.max(0,Number(p.toBeIssueQty||0)-issued)+" "+String(p.unit||"")+".");}
    for(let i=0;i<normalized.length;i++){const p:any=poMap.get(normalized[i].toBeIssueRowId);const key=String(p.inputMaterial||"").trim().toLowerCase();const inv=stockBalances.get([key,String(normalized[i].unit).trim().toLowerCase()].join("::"));const available=Number(inv?.onHand||0);const requested=normalized.find((x:any)=>x.toBeIssueRowId===normalized[i].toBeIssueRowId)!.manualIssueQty;if(!inv||available+0.000001<requested)throw new Error("Inventory shortage for "+String(p.inputMaterial||"item")+". Available: "+available+" "+normalized[i].unit+".");}
    const n=Number(seq.data()?.lastNumber||0)+1;const now=new Date();const fyStart=now.getUTCMonth()>=3?now.getUTCFullYear():now.getUTCFullYear()-1;const fy=String(fyStart).slice(-2)+"-"+String(fyStart+1).slice(-2);challanNo=fy+"/IC-"+n;
    tx.set(sequenceRef,{lastNumber:n,financialYear:fy,updatedAt:FieldValue.serverTimestamp()},{merge:true});
    for(let i=0;i<normalized.length;i++){const item=normalized[i],p:any=poMap.get(item.toBeIssueRowId);const inv=stockBalances.get([String(p.inputMaterial||"").trim().toLowerCase(),item.unit.toLowerCase()].join("::"));const ref=issueCollection.doc();tx.create(ref,{challanNo,date:challanDate,poNo,supplierName,address:validationText(b.address,1000),gstNo:validationText(b.gstNo,40),buyerName:validationText(b.buyerName,200),toBeIssueRowId:item.toBeIssueRowId,styleNo:String(p.styleNo||""),process:String(p.process||""),itemDescription:String(p.inputMaterial||""),fold:item.fold||validationText(b.fold,100),issueQty:item.qty,unit:item.unit,rollNo:item.rollNo,remarks:item.remarks,inventoryAvailable:Number(inv?.onHand||0),createdAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail});const stockRef=companyRef.collection("inventoryTransactions").doc();tx.create(stockRef,{itemCode:String(inv?.itemCode||("ITEM-"+String(p.inputMaterial||"").slice(0,50))),itemName:String(p.inputMaterial||""),warehouse:String(b.warehouse||"Main Warehouse"),movement:"OUT",quantity:item.qty,unit:item.unit,reference:challanNo,notes:"Issue Chalan "+challanNo+" · Roll "+item.rollNo,createdAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,sourceModule:"issue-chalan",sourceDocumentId:ref.id});}
   });
   const saved=await issueCollection.where("challanNo","==",challanNo).get();if(saved.size!==normalized.length)return reply(res,500,{error:"Issue Chalan save verification failed."});
   return reply(res,201,{success:true,verified:true,challanNo,records:saved.docs.map((d:any)=>({id:d.id,...d.data()}))});
  }
  if(resource==="process-issue"){
   const collection=root.doc("processIssueData").collection("records");
   const [recordsSnap,poSnap,processSnap,supplierSnap,unitSnap,materialSnap,salesSnap,sequenceSnap]=await Promise.all([
    collection.orderBy("createdAt","desc").limit(3000).get(),
    root.doc("poData").collection("records").orderBy("timestamp","desc").limit(2000).get(),
    companyRef.collection("masters").doc("processes").collection("records").limit(500).get(),
    companyRef.collection("masters").doc("suppliers").collection("records").limit(500).get(),
    companyRef.collection("masters").doc("units").collection("records").limit(500).get(),
    companyRef.collection("masters").doc("raw-materials").collection("records").limit(500).get(),
    root.doc("salesOrders").collection("records").orderBy("createdAt","desc").limit(2000).get(),
    root.doc("processIssueSequence").get()
   ]);
   const rows=(snap:any)=>snap.docs.map((d:any)=>({id:d.id,...d.data()}));
   const records=rows(recordsSnap).filter((x:any)=>!x.deletedAt),poData=rows(poSnap),active=(snap:any)=>rows(snap).filter((x:any)=>x.status!=="Inactive"&&!x.deletedAt),processes=active(processSnap),suppliers=active(supplierSnap),units=active(unitSnap),rawMaterials=active(materialSnap),salesOrders=rows(salesSnap);
   const nextPoNo="PI-"+String(Number(sequenceSnap.data()?.lastNumber||0)+1).padStart(5,"0");
   if(req.method==="DELETE"){const result=await deleteOperationRecord(collection,String(req.query?.id||req.body?.id||""));return reply(res,result.status,result.body);}if(req.method==="GET")return reply(res,200,{records,poData,processes,suppliers,units,rawMaterials,salesOrders,nextPoNo});
   if(req.method!=="POST")return reply(res,405,{error:"Process Issue supports GET and POST only."});
   const b=req.body||{},poNo=validationText(b.poNo,120),issueDate=String(b.issueDate||""),soNo=validationText(b.soNo,100),styleNo=validationText(b.styleNo,120),vendorName=validationText(b.vendorName,200),process=validationText(b.process,120),expectedDeliveryDate=String(b.expectedDeliveryDate||""),productName=validationText(b.productName,250),uom=validationText(b.uom,40),issueQty=Number(b.issueQty),rate=Number(b.rate||0);
   if(!poNo||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(issueDate)||!soNo||!styleNo||!vendorName||!process||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(expectedDeliveryDate)||!productName||!uom||!Number.isFinite(issueQty)||issueQty<=0||!Number.isFinite(rate)||rate<0)return reply(res,400,{error:"PO No, valid Issue Date, SO No, Style No, Vendor, Process, Expected Delivery Date, Product, positive Issue Qty, UOM and valid Rate are required."});
   const pct=(v:any)=>{const n=Number(String(v??"0").replace("%",""));return Number.isFinite(n)&&n>=0&&n<=100?n:NaN;};
   const sgst=pct(b.sgst),cgst=pct(b.cgst),igst=pct(b.igst);
   if([sgst,cgst,igst].some((x:number)=>!Number.isFinite(x))||((sgst>0||cgst>0)&&igst>0))return reply(res,400,{error:"Select valid GST rates. SGST/CGST and IGST cannot be applied together."});
   const base=issueQty*rate,totalValue=Number((base*(1+(sgst+cgst+igst)/100)).toFixed(2));
   const materials=Array.isArray(b.materials)?b.materials.slice(0,100).map((x:any)=>({material:validationText(x.material,200),materialId:validationText(x.materialId,100),qty:Number(x.qty||0),uom:validationText(x.uom,30)})).filter((x:any)=>x.material||x.qty):[];
   if(materials.some((x:any)=>!x.material||!x.materialId||!Number.isFinite(x.qty)||x.qty<=0||!x.uom))return reply(res,400,{error:"Material Details rows require a Raw Material Master selection, positive Issue Qty and Unit."});
   for(const item of materials){const master=rawMaterials.find((x:any)=>x.id===item.materialId&&x.name===item.material);if(!master)return reply(res,400,{error:"Material Name must be selected from Raw Material Master."});}
   const poType=String(b.poType||"Existing");
   if(poType==="Existing"&&!poData.some((x:any)=>String(x.poNo||"")===poNo))return reply(res,400,{error:"Selected Existing PO was not found in Purchase Register. Refresh and select again."});
   if(poType==="New"){
    const seqRef=root.doc("processIssueSequence");
    await db.runTransaction(async(tx:any)=>{const seq=await tx.get(seqRef);const next=Number(seq.data()?.lastNumber||0)+1;const generated="PI-"+String(next).padStart(5,"0");if(poNo!==generated)throw new Error("PO number changed. Refresh the form and try again.");tx.set(seqRef,{lastNumber:next,updatedAt:FieldValue.serverTimestamp()},{merge:true});});
   }
   const salesOrder=salesOrders.find((x:any)=>String(x.docNo||"")===soNo);
   if(!salesOrder||!(salesOrder.lines||[]).some((x:any)=>String(x.stylesNo||"").trim()===styleNo))return reply(res,400,{error:"Selected Style No. does not belong to selected Sales Order."});
   const supplier=suppliers.find((x:any)=>String(x.name||"").trim()===vendorName);
   if(!supplier)return reply(res,400,{error:"Select Vendor Name from Supplier Master."});
   const processMaster=processes.find((x:any)=>String(x.name||"").trim()===process);
   if(!processMaster)return reply(res,400,{error:"Select Process from Process Master."});
   const unitMaster=units.find((x:any)=>String(x.name||"").trim()===uom);
   if(!unitMaster)return reply(res,400,{error:"Select UOM from Unit Master."});
   const ref=collection.doc();
   const data={poType,poNo,issueDate,soNo,styleNo,vendorName,vendorId:supplier.id,process,processId:processMaster.id,expectedDeliveryDate,remark:validationText(b.remark,1000),productName:styleNo,issueQty,uom,unitId:unitMaster.id,rate,sgst:String(b.sgst||"0%"),cgst:String(b.cgst||"0%"),igst:String(b.igst||"0%"),totalValue,materials,status:"Issued",createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,updatedBy:decoded.uid};
   await ref.set(data);const saved=await ref.get();if(!saved.exists)return reply(res,500,{error:"Process Issue Firestore save verification failed."});
   return reply(res,201,{verified:true,record:{id:ref.id,...saved.data()}});
  }
  if(resource==="grn"){
   const grnCollection=root.doc("grnData").collection("records");
   const [poSnap,grnSnap]=await Promise.all([
    root.doc("poData").collection("records").orderBy("timestamp","desc").limit(1000).get(),
    grnCollection.orderBy("createdAt","desc").limit(2000).get()
   ]);
   const rows=(snap:any)=>snap.docs.map((d:any)=>({id:d.id,...d.data()}));
   if(req.method==="PATCH"){
    const id=String(req.query?.id||req.body?.id||"");if(!/^[a-zA-Z0-9_-]{10,100}$/.test(id))return reply(res,400,{error:"Invalid GRN record ID."});
    const ref=grnCollection.doc(id),old=await ref.get();if(!old.exists)return reply(res,404,{error:"GRN record not found."});
    const invoiceNo=validationText(req.body?.invoiceNo,100),invoiceDate=String(req.body?.invoiceDate||"");
    if(invoiceDate&&!/^\\d{4}-\\d{2}-\\d{2}$/.test(invoiceDate))return reply(res,400,{error:"Invoice Date must use YYYY-MM-DD format."});
    const group=await grnCollection.where("grnNo","==",String(old.data()?.grnNo||"")).get();const batch=db.batch();
    for(const d of group.docs)batch.update(d.ref,{invoiceNo,invoiceDate,updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid,updatedByEmail:actorEmail});
    await batch.commit();return reply(res,200,{success:true,updatedRecords:group.size});
   }
   if(req.method==="DELETE"){const result=await deleteOperationRecord(grnCollection,String(req.query?.id||req.body?.id||""));return reply(res,result.status,result.body);}if(req.method==="DELETE"){const result=await deleteOperationRecord(grnCollection,String(req.query?.id||req.body?.id||""));return reply(res,result.status,result.body);}if(req.method==="GET")return reply(res,200,{poData:rows(poSnap),grnRecords:rows(grnSnap).filter((x:any)=>!x.deletedAt)});
   if(req.method!=="POST")return reply(res,405,{error:"GRN supports GET and POST only."});
   const body=req.body||{};
   const grnDate=String(body.grnDate||"");
   const vendorName=validationText(body.vendorName,200);
   const items=Array.isArray(body.items)?body.items:(body.poRowId?[{poRowId:body.poRowId,receivedQty:body.receivedQty,shrinkageQty:body.shrinkageQty||0}]:[]);
   if(!vendorName||!/^\d{4}-\d{2}-\d{2}$/.test(grnDate)||items.length<1||items.length>100)return reply(res,400,{error:"Vendor, valid GRN date and 1–100 PO item rows are required."});
   const normalized=items.map((item:any)=>({poRowId:String(item?.poRowId||""),receivedQty:Number(item?.receivedQty||0),shrinkageQty:Number(item?.shrinkageQty||0)}));
   const ids=normalized.map((x:any)=>x.poRowId);
   if(ids.some((id:string)=>!/^[a-zA-Z0-9_-]{10,100}$/.test(id))||new Set(ids).size!==ids.length)return reply(res,400,{error:"Each PO Data row must be valid and unique in a GRN."});
   if(normalized.some((x:any)=>!Number.isFinite(x.receivedQty)||!Number.isFinite(x.shrinkageQty)||x.receivedQty<0||x.shrinkageQty<0||x.receivedQty+x.shrinkageQty<=0))return reply(res,400,{error:"Receive Qty and Shrinkage Qty must be valid non-negative values; at least one must be greater than zero."});
   const poCollection=root.doc("poData").collection("records");
   const poRefs=normalized.map((x:any)=>poCollection.doc(x.poRowId));
   const sequenceRef=root.doc("grnSequence");
   let savedGrnNo="";
   await db.runTransaction(async(tx:any)=>{
    const sequenceSnap=await tx.get(sequenceRef);
    const poSnaps=await Promise.all(poRefs.map((ref:any)=>tx.get(ref)));
    const priorSnaps=await Promise.all(normalized.map((item:any)=>tx.get(grnCollection.where("poRowId","==",item.poRowId))));
    const poRows=poSnaps.map((snap:any)=>snap.exists?snap.data()||{}:null);
    if(poRows.some((p:any)=>!p))throw new Error("One or more selected PO Data rows no longer exist. Refresh GRN and try again.");
    for(let i=0;i<normalized.length;i++){
     const p=poRows[i];const item=normalized[i];
     if(String(p.vendorName||"")!==vendorName)throw new Error("Selected PO items must belong to the same vendor.");
     const consumed=priorSnaps[i].docs.reduce((n:number,d:any)=>n+Number(d.data()?.consumedQty??(Number(d.data()?.receivedQty||0)+Number(d.data()?.shrinkageQty||0))),0);
     const balance=Math.max(0,Number(p.orderQty||0)-consumed);
     if(item.receivedQty+item.shrinkageQty>balance+0.000001)throw new Error("PO "+String(p.poNo||"")+" / "+String(p.orderMaterial||"")+": outstanding balance is "+balance+" "+String(p.unit||"")+".");
    }
    const nextNumber=Number(sequenceSnap.data()?.lastNumber||0)+1;
    const now=new Date();const fyStart=now.getUTCMonth()>=3?now.getUTCFullYear():now.getUTCFullYear()-1;
    const fy=String(fyStart).slice(-2)+"-"+String(fyStart+1).slice(-2);
    savedGrnNo=body.testMode===true?fy+"/GRN-TEST-"+Date.now():fy+"/GR-"+nextNumber;
    if(body.testMode!==true)tx.set(sequenceRef,{lastNumber:nextNumber,financialYear:fy,updatedAt:FieldValue.serverTimestamp()},{merge:true});
    for(let i=0;i<normalized.length;i++){
     const p=poRows[i];const item=normalized[i];const grnRef=grnCollection.doc();
     const record:any={
      grnNo:savedGrnNo,grnDate,chalanNo:validationText(body.chalanNo,100),chalanDate:String(body.chalanDate||""),
      vendorName,remarks:validationText(body.remarks,2000),invoiceNo:body.invoice?.hasInvoice?validationText(body.invoice.invoiceNo,100):"",
      invoiceDate:body.invoice?.hasInvoice?String(body.invoice.invoiceDate||""):"",
      poRowId:item.poRowId,poNo:String(p.poNo||""),purchaseOrderId:String(p.purchaseOrderId||""),
      styleNo:String(p.styleNo||""),soNo:String(p.soNo||""),poDate:String(p.poDate||""),poType:String(p.poType||""),
      process:String(p.process||""),orderMaterial:String(p.orderMaterial||""),itemCode:String(p.rawMaterialCode||p.itemCode||""),
      receivedQty:item.receivedQty,shrinkageQty:item.shrinkageQty,consumedQty:item.receivedQty+item.shrinkageQty,
      orderedQty:Number(p.orderQty||0),unit:String(p.unit||"PCS"),rate:Number(p.rate||0),
      netAmount:Number(p.netAmount||0),cgst:Number(p.cgst||0),sgst:Number(p.sgst||0),igst:Number(p.igst||0),cgstPct:Number(p.netAmount||0)>0?Number(p.cgst||0)/Number(p.netAmount)*100:0,sgstPct:Number(p.netAmount||0)>0?Number(p.sgst||0)/Number(p.netAmount)*100:0,igstPct:Number(p.netAmount||0)>0?Number(p.igst||0)/Number(p.netAmount)*100:0,
      createdAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail
     };
     tx.create(grnRef,record);
     if(item.receivedQty>0){
      const stockRef=companyRef.collection("inventoryTransactions").doc();
      tx.create(stockRef,{itemCode:record.itemCode||("PO-"+record.poNo),itemName:record.orderMaterial,warehouse:String(body.warehouse||"Main Warehouse"),movement:"IN",quantity:item.receivedQty,unit:record.unit,reference:savedGrnNo,notes:"Goods received against "+record.poNo+(item.shrinkageQty>0?"; shrinkage "+item.shrinkageQty:""),createdAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,sourceModule:"grn",sourceDocumentId:grnRef.id});
     }
    }
   });
   const [savedSnap,stockSnap]=await Promise.all([
    grnCollection.where("grnNo","==",savedGrnNo).get(),
    companyRef.collection("inventoryTransactions").where("reference","==",savedGrnNo).get()
   ]);
   const savedRecords=savedSnap.docs.map((d:any)=>({id:d.id,...d.data()}));
   if(savedRecords.length!==normalized.length)return reply(res,500,{error:"GRN write verification failed. Saved line count does not match submitted items."});
   const expectedStockLines=normalized.filter((x:any)=>x.receivedQty>0).length;
   const expectedStockQty=normalized.reduce((n:number,x:any)=>n+x.receivedQty,0);
   const stockRecords=stockSnap.docs.map((d:any)=>d.data()).filter((x:any)=>x.movement==="IN"&&x.sourceModule==="grn");
   const actualStockQty=stockRecords.reduce((n:number,x:any)=>n+Number(x.quantity||0),0);
   const inventoryVerified=stockRecords.length===expectedStockLines&&Math.abs(actualStockQty-expectedStockQty)<0.000001;
   const firestoreVerified=savedRecords.length===normalized.length;
   if(body.testMode===true){
    const cleanup=db.batch();
    savedSnap.docs.forEach((d:any)=>cleanup.delete(d.ref));
    stockSnap.docs.filter((d:any)=>d.data()?.sourceModule==="grn"&&d.data()?.reference===savedGrnNo).forEach((d:any)=>cleanup.delete(d.ref));
    await cleanup.commit();
    const [remainingGrn,remainingStock]=await Promise.all([
     grnCollection.where("grnNo","==",savedGrnNo).get(),
     companyRef.collection("inventoryTransactions").where("reference","==",savedGrnNo).get()
    ]);
    const cleanupVerified=remainingGrn.empty&&remainingStock.docs.every((d:any)=>d.data()?.sourceModule!=="grn"||d.data()?.reference!==savedGrnNo);
    return reply(res,201,{success:true,verified:firestoreVerified&&inventoryVerified&&cleanupVerified,testMode:true,firestoreVerified,inventoryVerified,cleanupVerified,inventoryVerification:{expectedLines:expectedStockLines,actualLines:stockRecords.length,expectedQty:expectedStockQty,actualQty:actualStockQty},grnNo:savedGrnNo,records:savedRecords,record:savedRecords[0]});
   }
   return reply(res,201,{success:true,verified:firestoreVerified,firestoreVerified,inventoryVerified,inventoryVerification:{expectedLines:expectedStockLines,actualLines:stockRecords.length,expectedQty:expectedStockQty,actualQty:actualStockQty},grnNo:savedGrnNo,records:savedRecords,record:savedRecords[0]});
  }
   if(resource==="process-issue-grn"){
   const collection=root.doc("processIssueGrnData").collection("records");
   const processIssueCollection=root.doc("processIssueData").collection("records");
   const [processSnap,grnSnap]=await Promise.all([
    processIssueCollection.orderBy("createdAt","desc").limit(3000).get(),
    collection.orderBy("createdAt","desc").limit(3000).get()
   ]);
   const rows=(snap:any)=>snap.docs.map((d:any)=>({id:d.id,...d.data()}));
   if(req.method==="PATCH"){
    const id=String(req.query?.id||req.body?.id||"");if(!/^[a-zA-Z0-9_-]{10,100}$/.test(id))return reply(res,400,{error:"Invalid Process Issue GRN record ID."});
    const ref=collection.doc(id),old=await ref.get();if(!old.exists)return reply(res,404,{error:"Process Issue GRN record not found."});
    const b=req.body||{},updates:any={updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid,updatedByEmail:actorEmail};
    if(b.invoiceNo!==undefined||b.invoiceDate!==undefined){
     const invoiceNo=validationText(b.invoiceNo??old.data()?.invoiceNo,100),invoiceDate=String(b.invoiceDate??old.data()?.invoiceDate??"");
     if(invoiceDate&&!/^\\d{4}-\\d{2}-\\d{2}$/.test(invoiceDate))return reply(res,400,{error:"Invoice Date must use YYYY-MM-DD format."});
     const group=await collection.where("grnNo","==",String(old.data()?.grnNo||"")).get();const batch=db.batch();
     for(const d of group.docs)batch.update(d.ref,{invoiceNo,invoiceDate,updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid,updatedByEmail:actorEmail});
     if(b.rate===undefined){await batch.commit();return reply(res,200,{success:true,updatedRecords:group.size});}
     await batch.commit();
    }
    if(b.rate!==undefined){
     const rate=Number(b.rate);if(!Number.isFinite(rate)||rate<0)return reply(res,400,{error:"Rate must be a valid non-negative number."});
     const row=old.data()||{},oldNet=Number(row.netAmount||0),cgstPct=oldNet>0?Number(row.cgst||0)/oldNet:0,sgstPct=oldNet>0?Number(row.sgst||0)/oldNet:0,igstPct=oldNet>0?Number(row.igst||0)/oldNet:0;
     const netAmount=Number(row.orderedQty||0)*rate;
     Object.assign(updates,{rate,netAmount,cgst:netAmount*cgstPct,sgst:netAmount*sgstPct,igst:netAmount*igstPct});
    }
    if(b.invoiceNo===undefined&&b.invoiceDate===undefined&&b.rate===undefined)return reply(res,400,{error:"Provide invoice number, invoice date or rate to update."});
    if(b.rate!==undefined)await ref.update(updates);
    return reply(res,200,{success:true});
   }
   const processRows=rows(processSnap);
   const grnRecords=rows(grnSnap).filter((x:any)=>!x.deletedAt);
   const consumedById=new Map<string,number>();
   for(const g of grnRecords){const id=String(g.poRowId||"");consumedById.set(id,(consumedById.get(id)||0)+Number(g.consumedQty??(Number(g.receivedQty||0)+Number(g.shrinkageQty||0))));}
   const poData=processRows.map((p:any)=>({
    id:p.id,poNo:String(p.poNo||""),vendorName:String(p.vendorName||""),styleNo:String(p.styleNo||""),
    soNo:String(p.soNo||""),poDate:String(p.issueDate||""),poType:"Process",
    process:String(p.process||""),orderMaterial:String(p.productName||p.styleNo||""),
    orderQty:Number(p.issueQty||0),unit:String(p.uom||"PCS"),rate:Number(p.rate||0),
    netAmount:Number(p.issueQty||0)*Number(p.rate||0),
    cgst:Number(p.issueQty||0)*Number(p.rate||0)*Number(String(p.cgst||"0").replace("%","")||0)/100,
    sgst:Number(p.issueQty||0)*Number(p.rate||0)*Number(String(p.sgst||"0").replace("%","")||0)/100,
    igst:Number(p.issueQty||0)*Number(p.rate||0)*Number(String(p.igst||"0").replace("%","")||0)/100,
    pendingQty:Math.max(0,Number(p.issueQty||0)-(consumedById.get(p.id)||0)),
    issuedQty:Number(p.issueQty||0)
   })).filter((p:any)=>p.poNo&&p.vendorName&&p.orderQty>0&&p.pendingQty>0);
   if(req.method==="DELETE"){const result=await deleteOperationRecord(collection,String(req.query?.id||req.body?.id||""));return reply(res,result.status,result.body);}if(req.method==="GET")return reply(res,200,{poData,grnRecords});
   if(req.method!=="POST")return reply(res,405,{error:"Process Issue GRN supports GET and POST only."});
   const body=req.body||{};
   const grnDate=String(body.grnDate||"");
   const vendorName=validationText(body.vendorName,200);
   const items=Array.isArray(body.items)?body.items:[];
   if(!vendorName||!/^\d{4}-\d{2}-\d{2}$/.test(grnDate)||items.length<1||items.length>100)return reply(res,400,{error:"Vendor, valid GRN date and 1–100 Process Issue rows are required."});
   const normalized=items.map((item:any)=>({poRowId:String(item?.poRowId||""),receivedQty:Number(item?.receivedQty||0),shrinkageQty:Number(item?.shrinkageQty||0)}));
   const ids=normalized.map((x:any)=>x.poRowId);
   if(ids.some((id:string)=>!/^[a-zA-Z0-9_-]{10,100}$/.test(id))||new Set(ids).size!==ids.length)return reply(res,400,{error:"Each Process Issue Register row must be valid and unique in a GRN."});
   if(normalized.some((x:any)=>!Number.isFinite(x.receivedQty)||!Number.isFinite(x.shrinkageQty)||x.receivedQty<0||x.shrinkageQty<0||x.receivedQty+x.shrinkageQty<=0))return reply(res,400,{error:"Receive Qty and Shrinkage Qty must be valid non-negative values; at least one must be greater than zero."});
   const processRefs=normalized.map((x:any)=>processIssueCollection.doc(x.poRowId));
   const sequenceRef=root.doc("processIssueGrnSequence");
   let savedGrnNo="";
   await db.runTransaction(async(tx:any)=>{
    const sequenceSnap=await tx.get(sequenceRef);
    const processSnaps=await Promise.all(processRefs.map((ref:any)=>tx.get(ref)));
    const priorSnaps=await Promise.all(normalized.map((item:any)=>tx.get(collection.where("poRowId","==",item.poRowId))));
    const processRowsForSave=processSnaps.map((snap:any)=>snap.exists?snap.data()||{}:null);
    if(processRowsForSave.some((p:any)=>!p))throw new Error("One or more selected Process Issue rows no longer exist. Refresh Process Issue GRN and try again.");
    for(let i=0;i<normalized.length;i++){
     const p=processRowsForSave[i],item=normalized[i];
     if(String(p.vendorName||"")!==vendorName)throw new Error("Selected Process Issue entries must belong to the same vendor.");
     const consumed=priorSnaps[i].docs.reduce((n:number,d:any)=>n+Number(d.data()?.consumedQty??(Number(d.data()?.receivedQty||0)+Number(d.data()?.shrinkageQty||0))),0);
     const balance=Math.max(0,Number(p.issueQty||0)-consumed);
     if(item.receivedQty+item.shrinkageQty>balance+0.000001)throw new Error("Process Issue PO "+String(p.poNo||"")+" / "+String(p.productName||p.styleNo||"")+": outstanding balance is "+balance+" "+String(p.uom||"")+".");
    }
    const nextNumber=Number(sequenceSnap.data()?.lastNumber||0)+1;
    const now=new Date();const fyStart=now.getUTCMonth()>=3?now.getUTCFullYear():now.getUTCFullYear()-1;
    const fy=String(fyStart).slice(-2)+"-"+String(fyStart+1).slice(-2);
    savedGrnNo=body.testMode===true?fy+"/PIGRN-TEST-"+Date.now():fy+"/PIGR-"+nextNumber;
    if(body.testMode!==true)tx.set(sequenceRef,{lastNumber:nextNumber,financialYear:fy,updatedAt:FieldValue.serverTimestamp()},{merge:true});
    for(let i=0;i<normalized.length;i++){
     const p=processRowsForSave[i],item=normalized[i],ref=collection.doc();
     const orderMaterial=String(p.productName||p.styleNo||"");
     const issuedQty=Number(p.issueQty||0),rate=Number(p.rate||0),netAmount=issuedQty*rate;
     const percent=(v:any)=>Number(String(v||"0").replace("%",""))||0;
     const cgstPct=percent(p.cgst),sgstPct=percent(p.sgst),igstPct=percent(p.igst);
     const record:any={
      processIssueGrnNo:savedGrnNo,grnNo:savedGrnNo,grnDate,chalanNo:validationText(body.chalanNo,100),chalanDate:String(body.chalanDate||""),
      vendorName,remarks:validationText(body.remarks,2000),invoiceNo:body.invoice?.hasInvoice?validationText(body.invoice.invoiceNo,100):"",
      invoiceDate:body.invoice?.hasInvoice?String(body.invoice.invoiceDate||""):"",
      poRowId:item.poRowId,poNo:String(p.poNo||""),styleNo:String(p.styleNo||""),soNo:String(p.soNo||""),
      poDate:String(p.issueDate||""),poType:"Process",process:String(p.process||""),orderMaterial,
      itemCode:String(p.styleNo||p.poNo||""),receivedQty:item.receivedQty,shrinkageQty:item.shrinkageQty,
      consumedQty:item.receivedQty+item.shrinkageQty,orderedQty:issuedQty,unit:String(p.uom||"PCS"),rate,
      netAmount,cgst:netAmount*cgstPct/100,sgst:netAmount*sgstPct/100,igst:netAmount*igstPct/100,
      createdAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail
     };
     tx.create(ref,record);
     if(item.receivedQty>0){
      const stockRef=companyRef.collection("inventoryTransactions").doc();
      tx.create(stockRef,{itemCode:record.itemCode||("PI-"+record.poNo),itemName:record.orderMaterial,warehouse:String(body.warehouse||"Main Warehouse"),movement:"IN",quantity:item.receivedQty,unit:record.unit,reference:savedGrnNo,notes:"Process goods received against "+record.poNo+(item.shrinkageQty>0?"; shrinkage "+item.shrinkageQty:""),createdAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,sourceModule:"process-issue-grn",sourceDocumentId:ref.id});
     }
    }
   });
   const [savedSnap,stockSnap]=await Promise.all([
    collection.where("processIssueGrnNo","==",savedGrnNo).get(),
    companyRef.collection("inventoryTransactions").where("reference","==",savedGrnNo).get()
   ]);
   const savedRecords=savedSnap.docs.map((d:any)=>({id:d.id,...d.data()}));
   if(savedRecords.length!==normalized.length)return reply(res,500,{error:"Process Issue GRN write verification failed. Saved line count does not match submitted items."});
   const expectedStockLines=normalized.filter((x:any)=>x.receivedQty>0).length;
   const expectedStockQty=normalized.reduce((n:number,x:any)=>n+x.receivedQty,0);
   const stockRecords=stockSnap.docs.map((d:any)=>d.data()).filter((x:any)=>x.movement==="IN"&&x.sourceModule==="process-issue-grn");
   const actualStockQty=stockRecords.reduce((n:number,x:any)=>n+Number(x.quantity||0),0);
   const inventoryVerified=stockRecords.length===expectedStockLines&&Math.abs(actualStockQty-expectedStockQty)<0.000001;
   const firestoreVerified=savedRecords.length===normalized.length;
   if(body.testMode===true){
    const cleanup=db.batch();savedSnap.docs.forEach((d:any)=>cleanup.delete(d.ref));
    stockSnap.docs.filter((d:any)=>d.data()?.sourceModule==="process-issue-grn"&&d.data()?.reference===savedGrnNo).forEach((d:any)=>cleanup.delete(d.ref));
    await cleanup.commit();
    const [remainingGrn,remainingStock]=await Promise.all([collection.where("processIssueGrnNo","==",savedGrnNo).get(),companyRef.collection("inventoryTransactions").where("reference","==",savedGrnNo).get()]);
    const cleanupVerified=remainingGrn.empty&&remainingStock.docs.every((d:any)=>d.data()?.sourceModule!=="process-issue-grn"||d.data()?.reference!==savedGrnNo);
    return reply(res,201,{success:true,verified:firestoreVerified&&inventoryVerified&&cleanupVerified,testMode:true,firestoreVerified,inventoryVerified,cleanupVerified,inventoryVerification:{expectedLines:expectedStockLines,actualLines:stockRecords.length,expectedQty:expectedStockQty,actualQty:actualStockQty},processIssueGrnNo:savedGrnNo,records:savedRecords,record:savedRecords[0]});
   }
   return reply(res,201,{success:true,verified:firestoreVerified,firestoreVerified,inventoryVerified,inventoryVerification:{expectedLines:expectedStockLines,actualLines:stockRecords.length,expectedQty:expectedStockQty,actualQty:actualStockQty},processIssueGrnNo:savedGrnNo,records:savedRecords,record:savedRecords[0]});
  }
   if(resource==="history-reports"){
    if(req.method!=="GET")return reply(res,405,{error:"History reports support GET only."});
    const read=(name:string,limit=3000)=>root.doc(name).collection("records").limit(limit).get();
    const readOps=(name:string,field="timestamp",limit=3000)=>root.doc(name).collection("records").limit(limit).get();
    const [poSnap,toIssueSnap,grnSnap,processSnap,processGrnSnap,issueSnap,salesSnap,invoiceSnap,debitSnap]=await Promise.all([
     readOps("poData","timestamp",3000),readOps("toBeIssueData","timestamp",3000),read("grnData",3000),read("processIssueData",3000),read("processIssueGrnData",3000),read("issueChalanData",3000),read("salesOrders",2000),read("generalInvoices",2000),read("debitNotes",2000)
    ]);
    const rows=(snap:any)=>snap.docs.map((d:any)=>({id:d.id,...d.data()}));
    return reply(res,200,{poData:rows(poSnap),toBeIssueData:rows(toIssueSnap),grnRecords:rows(grnSnap),processIssues:rows(processSnap),processIssueGrnRecords:rows(processGrnSnap),issueChalanRecords:rows(issueSnap),salesOrders:rows(salesSnap),generalInvoices:rows(invoiceSnap),debitNotes:rows(debitSnap)});
   }
   if(resource==="reports"){
    const [purchases,sales,production,attendance,leaves,payroll,journals,stock]=await Promise.all([
     root.doc("purchaseOrders").collection("records").limit(500).get(),root.doc("salesOrders").collection("records").limit(500).get(),
     root.doc("productionOrders").collection("records").limit(500).get(),root.doc("attendance").collection("records").limit(500).get(),
     root.doc("leaveRequests").collection("records").limit(500).get(),root.doc("payrollRuns").collection("records").limit(500).get(),
     root.doc("journalEntries").collection("records").limit(500).get(),
     companyRef.collection("inventoryTransactions").orderBy("createdAt","desc").limit(500).get()
    ]);
    const sum=(snap:any,key:string)=>snap.docs.reduce((n:number,d:any)=>n+Number(d.data()?.[key]||0),0);
    const stockRows=stock.docs.map((d:any)=>d.data());const stockNet=stockRows.reduce((n:number,x:any)=>n+(x.movement==="IN"||x.movement==="ADJUSTMENT"&&x.adjustmentDirection!=="OUT"?1:-1)*Number(x.quantity||0),0);
    const journalRows=journals.docs.map((d:any)=>d.data());
    const accountBalances=new Map<string,any>();
    for(const journal of journalRows){
     if(journal.status!=="Posted"&&journal.status!=="Reversed")continue;
     const factor=journal.status==="Reversed"?-1:1;
     for(const line of (journal.lines||[])){
      const key=String(line.accountCode||"UNKNOWN");
      const row=accountBalances.get(key)||{accountCode:key,accountName:String(line.accountName||key),debit:0,credit:0,balance:0};
      row.debit+=factor*Number(line.debit||0);row.credit+=factor*Number(line.credit||0);
      row.balance=row.debit-row.credit;accountBalances.set(key,row);
     }
    }
    const trialBalance=[...accountBalances.values()].sort((a,b)=>a.accountCode.localeCompare(b.accountCode));
    const trialDebit=trialBalance.reduce((n:number,x:any)=>n+x.debit,0);
    const trialCredit=trialBalance.reduce((n:number,x:any)=>n+x.credit,0);
    return reply(res,200,{trialBalance,trialBalanceTotals:{debit:trialDebit,credit:trialCredit,balanced:Math.abs(trialDebit-trialCredit)<0.01},summary:{purchaseOrders:purchases.size,purchaseValue:sum(purchases,"total"),salesOrders:sales.size,salesValue:sum(sales,"total"),productionOrders:production.size,plannedProduction:sum(production,"plannedQty"),attendanceEntries:attendance.size,pendingLeaves:leaves.docs.filter((d:any)=>d.data().status==="Pending").length,payrollValue:sum(payroll,"netPay"),journalEntries:journals.size,postedDebits:journalRows.filter((x:any)=>x.status==="Posted").reduce((n:number,x:any)=>n+Number(x.totalDebit||0),0),stockNet},recent:{purchases:purchases.docs.slice(0,5).map((d:any)=>({id:d.id,...d.data()})),sales:sales.docs.slice(0,5).map((d:any)=>({id:d.id,...d.data()})),journals:journals.docs.slice(0,5).map((d:any)=>({id:d.id,...d.data()}))}});
   }
   const module=String(req.query?.module||req.body?.module||"");const config=MODULES[module];
   if(!config)return reply(res,400,{error:"Unknown business module."});
   const collection=root.doc(config.collection).collection("records");
   if(req.method==="GET"){const snap=await collection.orderBy("createdAt","desc").limit(500).get();return reply(res,200,{records:snap.docs.filter((d:any)=>!d.data()?.deletedAt).map((d:any)=>({id:d.id,...d.data()}))});}
   if(req.method==="POST"){
    const b=req.body||{};const data:any={};const allowed=["docNo","orderNo","entryNo","requestNo","payrollNo","journalNo","supplierName","supplierId","styleNo","soNo","poType","process","buyerName","taxMode","issueLines","customerName","location","salesPersonName","deliveryDate","supplierId","customerId","categoryId","categoryName","itemId","itemCode","itemName","rawMaterialId","rawMaterialCode","rawMaterialName","accessoryId","accessoryCode","accessoryName","productionRouteId","productionRouteName","processId","processName","storyName","styleName","color","fabric","garmentAvg","cost","revisedCost","totalQty","sizes","imageFileLink","imageFileName","employeeCode","employeeName","productCode","productName","plannedQty","producedQty","startDate","dueDate","orderDate","expectedDate","date","fromDate","toDate","period","checkIn","checkOut","leaveType","days","basic","hra","allowance","deduction","netPay","paymentDate","description","reason","notes","warehouse","status","lines","total","subtotal","taxTotal","totalDebit","totalCredit","accountCode","accountName","materials","accessories","accessoryNames","processes","processNames","invoiceDate","invoiceType","supplierInvoiceDate","supplierInvoiceNo","billInvNo","billInvAmount","invoiceFor","type","process","debitNo","debitDate","supplierInvoiceDate","purchaseOrder","invoiceNo","address","buyerName","reference","remark"];
    for(const k of allowed)if(b[k]!==undefined)data[k]=b[k];
    const docNo=String(data[config.number]||"").trim();if(!docNo)return reply(res,400,{error:config.number+" is required."});
    const duplicate=await collection.where(config.number,"==",docNo).limit(1).get();if(!duplicate.empty)return reply(res,409,{error:"Document number already exists."});
    if(config.party&&!String(data[config.party]||"").trim())return reply(res,400,{error:config.party+" is required."});
    if(config.lines){
     if(!Array.isArray(data.lines)||data.lines.length<2&&module==="accounting"||!Array.isArray(data.lines)||data.lines.length===0&&module!=="accounting")return reply(res,400,{error:"Add valid document line items."});
     if(module==="accounting"){
      let debit=0,credit=0;for(const line of data.lines){const d=Number(line.debit||0),c=Number(line.credit||0);if(!line.accountCode||!line.accountName||d<0||c<0||(!d&&!c)||(d&&c))return reply(res,400,{error:"Each journal line needs an account and either debit or credit."});debit+=d;credit+=c;}
      if(Math.abs(debit-credit)>0.01)return reply(res,400,{error:"Journal entry is not balanced. Total debit and credit must match."});
      data.totalDebit=debit;data.totalCredit=credit;
     }else{
      
      let subtotal=0,taxTotal=0;data.lines=data.lines.map((line:any,index:number)=>{const qty=Number(line.qty),rate=Number(line.rate),gstRate=Number(line.gstRate||0);if(module==="purchase"){if(!String(line.itemName||"").trim()||!Number.isFinite(qty)||qty<=0||!Number.isFinite(rate)||rate<0||gstRate<0||gstRate>100)throw new Error("Every PO line needs order material, positive quantity, valid rate and GST rate.");const netAmount=qty*rate;const taxAmount=netAmount*gstRate/100;const sgst=data.taxMode==="INTER"?0:taxAmount/2;const cgst=data.taxMode==="INTER"?0:taxAmount/2;const igst=data.taxMode==="INTER"?taxAmount:0;const value=netAmount+taxAmount;subtotal+=netAmount;taxTotal+=taxAmount;return{rawMaterialId:String(line.rawMaterialId||"").slice(0,120),rawMaterialCode:String(line.rawMaterialCode||"").slice(0,80),itemName:String(line.itemName).trim().slice(0,200),qty,unit:String(line.unit||"PCS").slice(0,30),rate,gstRate,netAmount,sgst,cgst,igst,value};}if(module==="general-invoice"){const styleNo=String(line.styleNo||"").trim(),productName=String(line.productName||"").trim(),description=String(line.description||"").trim(),unit=String(line.unit||"").trim();if(!styleNo||!productName||!description||!unit||!Number.isFinite(qty)||qty<=0||!Number.isFinite(rate)||rate<0||!Number.isFinite(gstRate)||gstRate<0||gstRate>100)throw new Error("Every General Invoice line needs Style No, Product Name, Description, positive Qty, UOM, Rate and valid GST%.");const netAmount=qty*rate,grossAmount=netAmount+(netAmount*gstRate/100);subtotal+=netAmount;taxTotal+=grossAmount-netAmount;return{styleNo,productName,description,qty,unit,rate,gstRate,netAmount,grossAmount};}if(module==="debit-note"){const styleNo=validationText(line.styleNo,120),poNo=validationText(line.poNo,100),debitNoterFor=validationText(line.debitNoterFor,500),amount=Number(line.amount),cgst=Number(line.cgst||0),sgst=Number(line.sgst||0),igst=Number(line.igst||0);if(!styleNo||!poNo||!debitNoterFor||!Number.isFinite(qty)||qty<=0||!Number.isFinite(rate)||rate<0||!Number.isFinite(amount)||amount<0||!Number.isFinite(cgst)||cgst<0||cgst>100||!Number.isFinite(sgst)||sgst<0||sgst>100||!Number.isFinite(igst)||igst<0||igst>100)throw new Error("Debit Note line "+(index+1)+" has invalid Style No, PO No, reason, Qty, Rate, Amount or GST percentage.");const base=qty*rate;if(Math.abs(amount-base)>0.01)throw new Error("Debit Note line "+(index+1)+" Amount must equal Qty × Rate.");const taxAmount=base*(cgst+sgst+igst)/100;subtotal+=base;taxTotal+=taxAmount;return{styleNo,poNo,soNo:validationText(line.soNo,100),buyerName:validationText(line.buyerName,200),debitNoterFor,qty,rate,amount:base,cgst,sgst,igst,total:base+taxAmount};}if(!line.itemCode||!line.itemName||!Number.isFinite(qty)||qty<=0||!Number.isFinite(rate)||rate<0||gstRate<0||gstRate>100)throw new Error("Every line needs item code, item name, positive quantity, valid rate and GST rate.");const amount=qty*rate,tax=amount*gstRate/100;subtotal+=amount;taxTotal+=tax;return{...(module==="sales"?{stylesNo:String(line.stylesNo||line.itemCode).slice(0,80),productDescription:String(line.productDescription||line.itemName).slice(0,200),sizeId:String(line.sizeId||"").slice(0,120),sizeName:String(line.sizeName||"").slice(0,80),unitId:String(line.unitId||"").slice(0,120),unitName:String(line.unitName||line.unit||"").slice(0,80),photoUrl:String(line.photoUrl||"").slice(0,3000),photoFileName:String(line.photoFileName||"").slice(0,200)}:{}),itemCode:String(line.itemCode).slice(0,80),itemName:String(line.itemName).slice(0,200),qty,unit:String(line.unit||"PCS").slice(0,30),rate,gstRate,amount,tax};});data.subtotal=subtotal;data.taxTotal=taxTotal;data.total=subtotal+taxTotal;
     }
    }
    if((module==="purchase"||module==="general-invoice"||module==="debit-note")&&data.supplierId){const supplier=await companyRef.collection("masters").doc("suppliers").collection("records").doc(String(data.supplierId)).get();if(!supplier.exists||supplier.data()?.status==="Inactive"||String(supplier.data()?.name||"").trim()!==String(data.supplierName||"").trim())return reply(res,400,{error:"Selected supplier is no longer active. Choose a supplier again."});}if((module==="general-invoice"||module==="debit-note")&&!data.supplierId)return reply(res,400,{error:"Select Supplier Name from Supplier Master."});if(module==="general-invoice"){data.invoiceDate=normalizeDateOnly(data.invoiceDate);const invoiceDate=String(data.invoiceDate||"");const match=invoiceDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);const year=match?Number(match[1]):0,month=match?Number(match[2]):0,day=match?Number(match[3]):0;const validCalendarDate=!!match&&month>=1&&month<=12&&day>=1&&day<=new Date(Date.UTC(year,month,0)).getUTCDate();if(!validCalendarDate)return reply(res,400,{error:"Enter a valid Invoice Date."});}if(module==="debit-note"){data.debitDate=normalizeDateOnly(data.debitDate);data.supplierInvoiceDate=normalizeDateOnly(data.supplierInvoiceDate);const debitDate=String(data.debitDate||"");const debitMatch=debitDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);const dy=debitMatch?Number(debitMatch[1]):0,dm=debitMatch?Number(debitMatch[2]):0,dd=debitMatch?Number(debitMatch[3]):0;if(!debitMatch||dm<1||dm>12||dd<1||dd>new Date(Date.UTC(dy,dm,0)).getUTCDate())return reply(res,400,{error:"Enter a valid Debit Note Date."});const invoiceDate=String(data.supplierInvoiceDate||"");const match=invoiceDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);const year=match?Number(match[1]):0,month=match?Number(match[2]):0,day=match?Number(match[3]):0;const validCalendarDate=!!match&&month>=1&&month<=12&&day>=1&&day<=new Date(Date.UTC(year,month,0)).getUTCDate();if(!validCalendarDate)return reply(res,400,{error:"Enter a valid Supplier Invoice Date."});if(!String(data.supplierInvoiceNo||"").trim())return reply(res,400,{error:"Supplier Invoice No is required."});}if(module==="purchase"){
    if(!["Material","Job work"].includes(String(data.poType||"")))return reply(res,400,{error:"Select PO Type: Material or Job work."});
    if(!["INTRA","INTER"].includes(String(data.taxMode||"")))return reply(res,400,{error:"Select SGST + CGST or IGST tax type."});
    if(!data.processId||!data.process)return reply(res,400,{error:"Select a Process Master record."});
    const processRecord=await companyRef.collection("masters").doc("processes").collection("records").doc(String(data.processId)).get();
    if(!processRecord.exists||processRecord.data()?.status==="Inactive"||String(processRecord.data()?.name||"").trim()!==String(data.process||"").trim())return reply(res,400,{error:"Selected Process Master record is no longer active."});
    if(!data.styleNo||!data.soNo||!data.buyerName)return reply(res,400,{error:"Select a Style No. from Sales Register."});
    const matchingSales=await root.doc("salesOrders").collection("records").where("docNo","==",String(data.soNo)).limit(5).get();
    const validSales=matchingSales.docs.map((d:any)=>d.data()).find((order:any)=>String(order.customerName||"").trim()===String(data.buyerName||"").trim()&&(order.lines||[]).some((line:any)=>String(line.stylesNo||"").trim()===String(data.styleNo||"").trim()));
    if(!validSales)return reply(res,400,{error:"Selected Style No., SO No. and Buyer Name do not match the Sales Register."});
    for(const line of data.lines||[]){if(!line.rawMaterialId)return reply(res,400,{error:"Select every Order Material from Raw Material Master."});const material=await companyRef.collection("masters").doc("raw-materials").collection("records").doc(String(line.rawMaterialId)).get();if(!material.exists||material.data()?.status==="Inactive"||String(material.data()?.name||"").trim()!==String(line.itemName||"").trim())return reply(res,400,{error:"Selected Order Material is no longer active in Raw Material Master."});}
if(!Array.isArray(data.issueLines)||data.issueLines.length!==data.lines.length||data.issueLines.length<1||data.issueLines.length>200)return reply(res,400,{error:"To Be Issue Material rows must match Order Material rows one-to-one."});if(data.lines.length>200)return reply(res,400,{error:"A PO can contain up to 200 material rows."});if(!String(data.orderDate||"").trim())return reply(res,400,{error:"PO Date is required."});data.issueLines=data.lines.map((orderLine:any,index:number)=>{const issueLine=data.issueLines[index]||{};const qty=Number(issueLine.qty);if(!Number.isFinite(qty)||qty<=0)throw new Error("Each To Be Issue row needs a positive issue quantity.");return{itemName:String(orderLine.itemName).trim().slice(0,200),qty,unit:String(orderLine.unit||"PCS").slice(0,30)};});}if(module==="manufacturing"&&(!Number.isFinite(Number(data.plannedQty))||Number(data.plannedQty)<=0))return reply(res,400,{error:"Planned quantity must be greater than zero."});
    if(module==="manufacturing"&&(!Array.isArray(b.materials)||!b.materials.length||b.materials.some((x:any)=>!x.itemCode||!x.itemName||!Number.isFinite(Number(x.qty))||Number(x.qty)<=0)))return reply(res,400,{error:"Add at least one valid raw material consumption line."});
    if(module==="manufacturing")data.materials=b.materials.map((x:any)=>({itemCode:String(x.itemCode).slice(0,80),itemName:String(x.itemName).slice(0,200),qty:Number(x.qty),unit:String(x.unit||"PCS").slice(0,30)}));
    if(module==="payroll"){for(const k of ["basic","hra","allowance","deduction"])data[k]=Number(data[k]||0);data.netPay=data.basic+data.hra+data.allowance-data.deduction;if(data.netPay<0)return reply(res,400,{error:"Payroll deductions cannot exceed earnings."});}
    if(module==="hr-attendance"&&(!data.employeeCode||!data.date))return reply(res,400,{error:"Employee code and attendance date are required."});
    if(module==="hr-leaves"&&(!data.employeeCode||!data.fromDate||!data.toDate||Number(data.days)<=0))return reply(res,400,{error:"Employee, leave dates and positive leave days are required."});
    if(module==="manufacturing"&&(!data.productCode||!data.productName))return reply(res,400,{error:"Finished product code and name are required."});
    const validation=validateBusinessDocument(module,data);if(!validation.valid)return reply(res,400,{error:validation.errors.join(" ")});Object.assign(data,validation.value);
    data.status=data.status|| (module==="hr-attendance"?"Present":module==="hr-leaves"?"Pending":"Draft");
    if(!config.statuses.includes(data.status))return reply(res,400,{error:"Invalid document status."});
    const ref=collection.doc();if(module==="purchase"){const batch=db.batch();batch.set(ref,{...data,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,updatedBy:decoded.uid});const poRows=companyRef.collection("operations").doc("poData").collection("records");for(const line of data.lines){const row=poRows.doc();batch.set(row,{timestamp:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,poNo:data.docNo,styleNo:data.styleNo||"",soNo:data.soNo||"",poDate:data.orderDate,poType:data.poType||"",process:data.process||"",vendorName:data.supplierName,buyerName:data.buyerName||"",rawMaterialId:line.rawMaterialId||"",rawMaterialCode:line.rawMaterialCode||"",orderMaterial:line.itemName,orderQty:line.qty,unit:line.unit,rate:line.rate,netAmount:line.netAmount,sgst:line.sgst,cgst:line.cgst,igst:line.igst,value:line.value,purchaseOrderId:ref.id});}const issueRows=companyRef.collection("operations").doc("toBeIssueData").collection("records");for(const line of data.issueLines){const row=issueRows.doc();batch.set(row,{timestamp:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,poNo:data.docNo,styleNo:data.styleNo||"",soNo:data.soNo||"",poDate:data.orderDate,poType:data.poType||"",process:data.process||"",vendorName:data.supplierName,buyerName:data.buyerName||"",inputMaterial:line.itemName,toBeIssueQty:line.qty,unit:line.unit,purchaseOrderId:ref.id});}await batch.commit();}else{await ref.set({...data,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,updatedBy:decoded.uid});}
    const persisted=await ref.get();if(!persisted.exists)return reply(res,500,{error:"Firestore write could not be verified. Please retry after checking the document list."});
    return reply(res,201,{verified:true,record:{id:ref.id,...persisted.data()}});
   }
   const id=String(req.query?.id||req.body?.id||"");if(!/^[a-zA-Z0-9_-]{10,100}$/.test(id))return reply(res,400,{error:"Invalid document ID."});const ref=collection.doc(id);const old=await ref.get();if(!old.exists)return reply(res,404,{error:"Document not found."});
   if(req.method==="PATCH"){
    const b=req.body||{};if(old.data()?.deletedAt)return reply(res,409,{error:"Archived records cannot be edited. Restore the record first."});const nextStatus=String(b.status||"");if(nextStatus){if(!config.statuses.includes(nextStatus))return reply(res,400,{error:"Invalid status."});const current=String(old.data()?.status||"Draft");const allowedTransitions:any={purchase:{Draft:["Approved","Cancelled"],Approved:["Received","Cancelled"]},sales:{Pending:["Processing","Cancelled"],Processing:["Dispatch","Cancelled"],Draft:["Confirmed","Cancelled"],Confirmed:["Dispatched","Cancelled"]},manufacturing:{Planned:["In Progress","Cancelled"],"In Progress":["Completed","Cancelled"]},"hr-leaves":{Pending:["Approved","Rejected"],Approved:["Cancelled"],Rejected:[]},payroll:{Draft:["Approved","Cancelled"],Approved:["Paid"]},accounting:{Draft:["Posted"],Posted:["Reversed"]}};const permitted=allowedTransitions[module]?.[current]||[];if(!permitted.includes(nextStatus))return reply(res,409,{error:"Status transition not allowed from "+current+" to "+nextStatus+"."});}
    const updates:any={};const editable=["status","notes","reason","checkIn","checkOut","paymentDate","producedQty","docNo","orderNo","entryNo","requestNo","payrollNo","journalNo","supplierName","supplierId","styleNo","soNo","poType","process","buyerName","taxMode","issueLines","customerName","location","salesPersonName","deliveryDate","customerId","categoryId","categoryName","itemId","itemCode","itemName","rawMaterialId","rawMaterialCode","rawMaterialName","accessoryId","accessoryCode","accessoryName","productionRouteId","productionRouteName","processId","processName","storyName","styleName","color","fabric","garmentAvg","cost","revisedCost","totalQty","sizes","imageFileLink","imageFileName","employeeCode","employeeName","productCode","productName","plannedQty","producedQty","startDate","dueDate","orderDate","expectedDate","date","fromDate","toDate","period","checkIn","checkOut","leaveType","days","basic","hra","allowance","deduction","netPay","description","warehouse","lines","total","subtotal","taxTotal","totalDebit","totalCredit","accountCode","accountName","materials","accessories","accessoryNames","processes","processNames","invoiceDate","invoiceType","supplierInvoiceDate","supplierInvoiceNo","billInvNo","billInvAmount","invoiceFor","type","debitNo","debitDate","purchaseOrder","invoiceNo","address","reference","remark"];for(const k of editable)if(b[k]!==undefined)updates[k]=b[k];if(module==="sales"){if(["Dispatch","Dispatched","Cancelled"].includes(String(old.data()?.status||"")))return reply(res,409,{error:"Dispatched or cancelled Sales Orders cannot be edited."});for(const k of ["docNo","customerName","location","salesPersonName","orderDate","deliveryDate","lines","accessories","accessoryNames","processes","processNames"])if(b[k]!==undefined)updates[k]=b[k];if(b.docNo!==undefined){const nextNo=String(b.docNo||"").trim();if(!nextNo)return reply(res,400,{error:"Sales Order number is required."});const duplicate=await collection.where("docNo","==",nextNo).limit(2).get();if(duplicate.docs.some((d:any)=>d.id!==id))return reply(res,409,{error:"Sales Order number already exists."});updates.docNo=nextNo;}if(b.customerName!==undefined&&!String(b.customerName||"").trim())return reply(res,400,{error:"Customer name is required."});if(b.lines!==undefined){if(!Array.isArray(b.lines)||!b.lines.length)return reply(res,400,{error:"Add at least one product line."});for(const line of b.lines){const qty=Number(line.qty);if(!String(line.stylesNo||line.itemCode||"").trim()||!String(line.productDescription||line.itemName||"").trim()||!Number.isFinite(qty)||qty<=0||!String(line.sizeName||"").trim()||!String(line.unitName||line.unit||"").trim())return reply(res,400,{error:"Every sales line needs Style No., description, size, positive quantity and unit."});}}}
    if(module==="manufacturing"&&nextStatus==="Completed"&&Number(b.producedQty??old.data()?.plannedQty)<=0)return reply(res,400,{error:"Produced quantity must be greater than zero."});
    if(Object.keys(updates).length===0)return reply(res,400,{error:"No supported changes supplied."});if(updates[config.number]!==undefined){const number=String(updates[config.number]||"").trim();if(!number)return reply(res,400,{error:config.number+" cannot be blank."});const duplicate=await collection.where(config.number,"==",number).limit(2).get();if(duplicate.docs.some((d:any)=>d.id!==id))return reply(res,409,{error:"Document number already exists."});}if(updates.lines!==undefined&&(!Array.isArray(updates.lines)||!updates.lines.length&&module!=="accounting"))return reply(res,400,{error:"Add valid document line items."});if(updates.lines!==undefined&&module!=="accounting"){let subtotal=0,taxTotal=0;for(const line of updates.lines){const qty=Number(line.qty||0),rate=Number(line.rate||0),gst=Number(line.gstRate||0);if(!Number.isFinite(qty)||qty<=0||!Number.isFinite(rate)||rate<0||!Number.isFinite(gst)||gst<0||gst>100)return reply(res,400,{error:"Updated document line has invalid quantity, rate or GST."});subtotal+=qty*rate;taxTotal+=qty*rate*gst/100;}updates.subtotal=subtotal;updates.taxTotal=taxTotal;updates.total=subtotal+taxTotal;}updates.updatedAt=FieldValue.serverTimestamp();updates.updatedBy=decoded.uid;
    if(module==="accounting"&&(nextStatus==="Posted"||nextStatus==="Reversed")){
     const journal=old.data()||{};const sign=nextStatus==="Reversed"?-1:1;
     const ledger=companyRef.collection("accountingLedger");const batch=db.batch();
     for(const line of (journal.lines||[])){
      const entry=ledger.doc();
      batch.set(entry,{journalId:id,journalNo:String(journal.journalNo||""),date:String(journal.date||""),accountCode:String(line.accountCode||""),accountName:String(line.accountName||""),debit:sign*Number(line.debit||0),credit:sign*Number(line.credit||0),description:String(journal.description||""),postingStatus:nextStatus,createdAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail});
     }
     batch.update(ref,{...updates,updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid});
     await batch.commit();return reply(res,200,{success:true,ledgerEntries:(journal.lines||[]).length,postingStatus:nextStatus});
    }
    if((module==="purchase"&&nextStatus==="Received")||(module==="sales"&&nextStatus==="Dispatched")||(module==="manufacturing"&&nextStatus==="Completed")){
     const ledger=companyRef.collection("inventoryTransactions");const docData=old.data()||{};const movements:any[]=[];
     if(module==="purchase"||module==="sales"){
      for(const line of (docData.lines||[])){movements.push({itemCode:String(line.itemCode||""),itemName:String(line.itemName||""),warehouse:String(docData.warehouse||"Main Warehouse"),movement:module==="purchase"?"IN":"OUT",quantity:Number(line.qty||0),unit:String(line.unit||"PCS"),reference:String(docData[config.number]||""),notes:module==="purchase"?"Goods received against purchase order":"Goods dispatched against sales order"});}
     }else{for(const material of (docData.materials||[])){movements.push({itemCode:String(material.itemCode||""),itemName:String(material.itemName||""),warehouse:String(docData.warehouse||"Main Warehouse"),movement:"OUT",quantity:Number(material.qty||0),unit:String(material.unit||"PCS"),reference:String(docData.orderNo||""),notes:"Raw material consumed in production"});}movements.push({itemCode:String(docData.productCode||""),itemName:String(docData.productName||""),warehouse:String(docData.warehouse||"Main Warehouse"),movement:"IN",quantity:Number(b.producedQty??docData.plannedQty??0),unit:String(docData.unit||"PCS"),reference:String(docData.orderNo||""),notes:"Finished goods received from production"});}
     if(movements.some(x=>!x.itemCode||!x.itemName||!Number.isFinite(x.quantity)||x.quantity<=0))return reply(res,400,{error:"Document lines or production quantity are invalid for stock posting."});
     if(module==="sales"||module==="manufacturing"){
      const current=await ledger.orderBy("createdAt","desc").limit(500).get();const balances=new Map<string,number>();
      for(const snap of current.docs){const row=snap.data();const key=[row.itemCode,row.warehouse||"Main Warehouse",row.unit||"PCS"].join("::");balances.set(key,(balances.get(key)||0)+(row.movement==="IN"?Number(row.quantity||0):row.movement==="OUT"?-Number(row.quantity||0):row.movement==="ADJUSTMENT"?(row.adjustmentDirection==="OUT"?-1:1)*Number(row.quantity||0):0));}
      for(const move of movements){const key=[move.itemCode,move.warehouse,move.unit].join("::");const available=balances.get(key)||0;if(move.movement==="OUT"&&available<move.quantity)return reply(res,409,{error:"Insufficient stock for "+move.itemCode+". Available: "+available+" "+move.unit+", required: "+move.quantity+"."});balances.set(key,available+(move.movement==="IN"?move.quantity:-move.quantity));}
     }
     const batch=db.batch();for(const move of movements){const entry=ledger.doc();batch.set(entry,{...move,createdAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,sourceModule:module,sourceDocumentId:id});}batch.update(ref,{...updates,updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid});await batch.commit();return reply(res,200,{success:true,stockEntries:movements.length});
    }
    await ref.update({...updates,updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid});return reply(res,200,{success:true});
   }
   if(req.method==="DELETE"){
    const mode=String(req.body?.mode||req.query?.mode||"soft");
    if(!["soft","permanent"].includes(mode))return reply(res,400,{error:"Delete mode must be soft or permanent."});
    const current=old.data()||{};
    if(current.deletedAt)return reply(res,409,{error:"This record is already archived."});
    if(mode==="soft"){await ref.update({deletedAt:FieldValue.serverTimestamp(),deletedBy:decoded.uid,deleteMode:"soft",updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid});return reply(res,200,{success:true,mode:"soft"});}
    if(!["Draft","Pending","Planned","Saved"].includes(String(current.status||"Draft")))return reply(res,409,{error:"Permanent delete is blocked for processed, posted, received, dispatched, paid or completed records."});
    const ledger=companyRef.collection("inventoryTransactions");
    const linkedStock=await ledger.where("sourceDocumentId","==",id).limit(1).get();
    const linkedLedger=await companyRef.collection("accountingLedger").where("journalId","==",id).limit(1).get();
    if(!linkedStock.empty||!linkedLedger.empty)return reply(res,409,{error:"Permanent delete blocked: linked stock or accounting ledger entries exist. Use Archive or reverse the linked transaction first."});
    if(module==="purchase"){
     const [poLinks,issueLinks]=await Promise.all([root.doc("poData").collection("records").where("purchaseOrderId","==",id).limit(1).get(),root.doc("toBeIssueData").collection("records").where("purchaseOrderId","==",id).limit(1).get()]);
     if(!poLinks.empty||!issueLinks.empty)return reply(res,409,{error:"Permanent delete blocked: this Purchase Order has linked PO / To Be Issue records."});
    }
    if(module==="sales"){
     const linkedPo=await root.doc("poData").collection("records").where("soNo","==",String(current.docNo||"")).limit(1).get();
     if(!linkedPo.empty)return reply(res,409,{error:"Permanent delete blocked: Purchase Orders are linked to this Sales Order."});
    }
    await ref.delete();return reply(res,200,{success:true,mode:"permanent"});
   }
   return reply(res,405,{error:"Method not allowed."});
  }
  if(resource==="masters-bulk"){
   if(req.method!=="POST")return reply(res,405,{error:"Bulk import supports POST only."});
   const companyId=String(req.body?.companyId||"");const type=String(req.body?.type||"");const rows=req.body?.rows;
   if(!/^[a-zA-Z0-9_-]{2,100}$/.test(companyId)||!TYPES.includes(type))return reply(res,400,{error:"Select a valid company and master."});
   if(!Array.isArray(rows)||rows.length<1||rows.length>100)return reply(res,400,{error:"Send between 1 and 100 rows per batch."});
   const company=await db.collection("companies").doc(companyId).get();if(!company.exists||company.data()?.active!==true)return reply(res,404,{error:"Company not found or inactive."});
   const records=db.collection("companies").doc(companyId).collection("masters").doc(type).collection("records");
   const prepared:any[]=[];const results:any[]=[];const seen=new Set<string>();
   for(const item of rows){
    const line=Number(item?.line)||0;const data=payload(item?.data);
    const code=String(data.code||"").trim();const name=String(data.name||"").trim();
    if(!code||!name){results.push({line,success:false,error:"Code and Name are required."});continue;}
    if(seen.has(code)){results.push({line,success:false,error:"Duplicate Code within this uploaded file."});continue;}seen.add(code);
    try{await validateDependencies(db,companyId,type,data);prepared.push({line,data,code});}
    catch(e:any){results.push({line,success:false,error:e.message});}
   }
   const existing=new Set<string>();
   for(let i=0;i<prepared.length;i+=30){const part=prepared.slice(i,i+30);if(part.length){const snap=await records.where("code","in",part.map(x=>x.code)).get();for(const d of snap.docs)existing.add(String(d.data()?.code||""));}}
   const writable=prepared.filter(x=>{if(existing.has(x.code)){results.push({line:x.line,success:false,error:"This code already exists."});return false;}return true;});
   if(writable.length){const batch=db.batch();for(const item of writable){const ref=records.doc();batch.create(ref,{...item.data,status:item.data.status||"Active",createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,updatedBy:decoded.uid});results.push({line:item.line,success:true,id:ref.id,code:item.code});}await batch.commit();}
   return reply(res,200,{success:true,processed:rows.length,imported:writable.length,failed:rows.length-writable.length,results:results.sort((a,b)=>a.line-b.line)});
  }
  if(resource!=="masters")return reply(res,404,{error:"Unknown API resource."});
  const companyId=String(req.query?.companyId||req.body?.companyId||"");const type=String(req.query?.type||req.body?.type||"");
  if(!/^[a-zA-Z0-9_-]{2,100}$/.test(companyId)||!TYPES.includes(type))return reply(res,400,{error:"Select a valid company and master."});
  const company=await db.collection("companies").doc(companyId).get();if(!company.exists||company.data()?.active!==true)return reply(res,404,{error:"Company not found or inactive."});
  const records=db.collection("companies").doc(companyId).collection("masters").doc(type).collection("records");
  if(req.method==="GET"){const snap=await records.limit(500).get();const rows=snap.docs.filter((d:any)=>!d.data()?.deletedAt).map(d=>({id:d.id,...d.data()})).sort((a:any,b:any)=>String(b.updatedAt?.toDate?.()||"").localeCompare(String(a.updatedAt?.toDate?.()||"")));return reply(res,200,{records:rows});}
  if(req.method==="POST"){const data=payload(req.body);try{await validateDependencies(db,companyId,type,data);}catch(e:any){return reply(res,400,{error:e.message});}if(!String(data.code||"").trim()||!String(data.name||"").trim())return reply(res,400,{error:"Code and Name are required."});const dupe=await records.where("code","==",data.code).limit(1).get();if(!dupe.empty)return reply(res,409,{error:"This code already exists."});const ref=records.doc();await ref.set({...data,status:data.status||"Active",createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp(),createdBy:decoded.uid,createdByEmail:actorEmail,updatedBy:decoded.uid});return reply(res,201,{record:{id:ref.id,...data}});}
  const id=String(req.query?.id||req.body?.id||"");if(!/^[a-zA-Z0-9_-]{10,100}$/.test(id))return reply(res,400,{error:"Invalid record ID."});const ref=records.doc(id);const old=await ref.get();if(!old.exists)return reply(res,404,{error:"Record not found."});
  if(req.method==="DELETE"){
   const mode=String(req.body?.mode||req.query?.mode||"soft");if(!["soft","permanent"].includes(mode))return reply(res,400,{error:"Delete mode must be soft or permanent."});if(mode==="soft"){await ref.update({status:"Inactive",deletedAt:FieldValue.serverTimestamp(),deletedBy:decoded.uid,deleteMode:"soft",updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid});return reply(res,200,{success:true,mode:"soft"});}
   const dependents=Object.entries(DEPENDENCIES).filter(([child,refs])=>Object.entries(refs).some(([field,parent])=>parent===type));
   for(const [child,refs] of dependents){for(const [field,parent] of Object.entries(refs)){if(parent!==type)continue;const used=await db.collection("companies").doc(companyId).collection("masters").doc(child).collection("records").where(field,"==",id).limit(1).get();if(!used.empty)return reply(res,409,{error:"This master is linked to "+child+" records. Remove or change those links before deleting it."});}}
   await ref.delete();return reply(res,200,{success:true});}
  const changes=payload(req.body);try{await validateDependencies(db,companyId,type,{...old.data(),...changes});}catch(e:any){return reply(res,400,{error:e.message});}if(changes.code!==undefined&&changes.code!==old.data()?.code){const dupe=await records.where("code","==",changes.code).limit(1).get();if(!dupe.empty)return reply(res,409,{error:"This code already exists."});}if(changes.code!==undefined&&!String(changes.code).trim()||changes.name!==undefined&&!String(changes.name).trim())return reply(res,400,{error:"Code and Name cannot be blank."});
  await ref.update({...changes,updatedAt:FieldValue.serverTimestamp(),updatedBy:decoded.uid});return reply(res,200,{success:true});
 }catch(e:any){console.error("ERP API failure",e);const expired=e?.code==="auth/id-token-expired";return reply(res,expired?401:500,{error:expired?"Session expired. Refreshing your session…":"ERP API failed. Verify Firebase Admin configuration and try again."});}
}