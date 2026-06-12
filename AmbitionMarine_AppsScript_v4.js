// ================================================================
//  AMBITION MARINE PMS — Google Apps Script v4
//
//  v4 CHANGES (data-safe update):
//  ✅ Existing data kabhi delete nahi hoga — runSetup safe hai
//  ✅ doPost crash fix — postData missing hone par bhi safe
//  ✅ buildResponse helper — consistent JSON output
//  ✅ ?action=ping — quick connection test
//  ✅ Saare v3 features intact: Users, Recycle Bin, CRUD
//
//  DEPLOYMENT STEPS (IMPORTANT — FOLLOW EXACTLY):
//  1. Google Sheets kholo → Extensions → Apps Script
//  2. Yeh poora code paste karo (purana sab delete karke)
//  3. Ctrl+S se save karo
//  4. runSetup() run karo SIRF agar nayi sheet hai
//     → Existing data wali sheet hai? runSetup() mat chalao
//        (data safe hai, kuch karne ki zaroorat nahi)
//  5. Deploy → NEW Deployment → Web App  ← NAYA deployment banana
//     - Execute as:    Me
//     - Who has access: Anyone           ← ZAROOR "Anyone" ho
//  6. "Deploy" click karo → URL copy karo
//  7. HTML file mein HARDCODED_SHEETS_URL mein naya URL daalo
//
//  ⚠️  "Anyone with Google account" kaam NAHI karega
//      Sirf "Anyone" (bina account ke bhi) kaam karta hai
// ================================================================

// ── Sheet Names ──────────────────────────────────────────────────
const SHEETS = {
  projects:    'Projects',
  tasks:       'Tasks',
  employees:   'Employees',
  resources:   'Resources',
  documents:   'Documents',
  budget:      'Budget',
  risks:       'Risks',
  milestones:  'Milestones',
  users:       'Users',        // NEW: Login users
  recycleBin:  'Recycle Bin'  // NEW: Deleted items
};

// ── Column Headers ────────────────────────────────────────────────
const HEADERS = {
  Projects:      ['id','name','category','desc','start','end','budget','manager','managerId','status','progress','priority','createdAt'],
  Tasks:         ['id','name','projectId','assigneeId','assignee','priority','status','due','progress','notes','createdAt'],
  Employees:     ['id','name','empId','role','dept','email','phone','projectId','status','joining','salary','skills','createdAt'],
  Resources:     ['id','name','type','projectId','avail','status','notes'],
  Documents:     ['id','name','type','projectId','uploaderId','uploader','link','desc','date'],
  Budget:        ['id','projectId','allocated','spent','category','period','notes'],
  Risks:         ['id','desc','projectId','ownerId','severity','probability','status','impact','mitigation','createdAt'],
  Milestones:    ['id','name','projectId','date','status','responsibleId','desc'],
  // NEW: Users sheet — aap in logo ko login allow karte ho
  Users:         ['id','name','email','password','role','status','createdAt'],
  // NEW: Recycle Bin — deleted items yahan aate hain
  'Recycle Bin': ['id','originalId','itemType','itemName','deletedBy','deletedAt','data']
};

// ================================================================
//  GET REQUEST
// ================================================================
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'all';
  
  // ── WRITE actions via GET (postToSheets GET mode) ──────────
  // Dashboard se data GET request mein aata hai (CORS-safe)
  const writeActions = [
    'addProject','updateProject','deleteProject',
    'addTask','updateTask','deleteTask',
    'addEmployee','updateEmployee','deleteEmployee',
    'addResource','updateResource','deleteResource',
    'addRisk','updateRisk','deleteRisk',
    'addMilestone','updateMilestone','deleteMilestone',
    'addDocument','updateDocument','deleteDocument',
    'addBudget','updateBudget','deleteBudget',
    'addUser','updateUser','deleteUser',
    'addToRecycleBin','restoreFromBin','deleteFromBin'
  ];
  
  if (writeActions.indexOf(action) !== -1) {
    try {
      const dataParam = e.parameter.data;
      if (!dataParam) return buildResponse({ success: false, error: 'No data param' });
      const row = JSON.parse(decodeURIComponent(dataParam));
      const result = handleAction(action, row);
      return buildResponse(result);
    } catch(err) {
      return buildResponse({ success: false, error: err.message });
    }
  }
  
  // ── READ actions ──────────────────────────────────────────
  let result;
  try {
    if      (action === 'all')        result = getAllData();
    else if (action === 'users')      result = { users: getSheetData('Users') };
    else if (action === 'recycleBin') result = { items: getSheetData('Recycle Bin') };
    else if (action === 'ping')       result = { ok: true, ts: new Date().toISOString() };
    else if (action === 'aiProxy') {
      // AI Proxy — Apps Script se Claude API call karo (CORS bypass for local HTML files)
      try {
        const rawData = e.parameter.data;
        if (!rawData) { result = { error: 'No data param' }; }
        else {
          const parsed = JSON.parse(decodeURIComponent(rawData));
          const prompt = parsed.prompt || '';
          if (!prompt) { result = { error: 'No prompt' }; }
          else {
            // UrlFetchApp — Apps Script mein CORS restriction nahi hoti
            const apiResp = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
              method: 'post',
              contentType: 'application/json',
              headers: {
                'x-api-key': PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY') || '',
                'anthropic-version': '2023-06-01'
              },
              payload: JSON.stringify({
                model: 'claude-haiku-4-5-20251001',
                max_tokens: 600,
                messages: [{ role: 'user', content: prompt }]
              }),
              muteHttpExceptions: true
            });
            const apiData = JSON.parse(apiResp.getContentText());
            if (apiData.error) result = { error: apiData.error.message };
            else result = {
              text: (apiData.content && apiData.content[0]) ? apiData.content[0].text : '',
              inputTokens:  (apiData.usage && apiData.usage.input_tokens)  || 0,
              outputTokens: (apiData.usage && apiData.usage.output_tokens) || 0
            };
          }
        }
      } catch(proxyErr) {
        result = { error: proxyErr.message };
      }
    }
    else if (SHEETS[action])          result = getSheetData(SHEETS[action]);
    else                              result = { error: 'Unknown action: ' + action };
  } catch (err) {
    result = { error: err.message, stack: err.stack };
  }
  return buildResponse(result);
}

// ── Saara data ek saath ────────────────────────────────────────────
function getAllData() {
  const data = { timestamp: new Date().toISOString() };
  // Users aur Recycle Bin alag endpoints se aata hai (security)
  const mainSheets = ['projects','tasks','employees','resources','documents','budget','risks','milestones'];
  mainSheets.forEach(key => {
    try {
      data[key] = getSheetData(SHEETS[key]);
    } catch(e) {
      data[key] = [];
      data[key + '_error'] = e.message;
    }
  });
  return data;
}

// ── Sheet → Objects Array ─────────────────────────────────────────
function getSheetData(sheetName) {
  const ss    = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) { createSheet(sheetName); return []; }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const data    = sheet.getDataRange().getValues();
  const headers = data[0].map(h => String(h).trim());
  const rows    = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (row.every(cell => cell === '' || cell === null || cell === undefined)) continue;
    const obj = {};
    headers.forEach((header, j) => {
      let val = row[j];
      if (val instanceof Date) {
        val = Utilities.formatDate(val, 'Asia/Kolkata', 'yyyy-MM-dd');
      }
      obj[header] = (val === null || val === undefined) ? '' : val;
    });
    rows.push(obj);
  }
  return rows;
}

// ================================================================
//  POST REQUEST
// ================================================================
function doPost(e) {
  let result;
  try {
    // Safety check: postData hona chahiye
    if (!e || !e.postData || !e.postData.contents) {
      return buildResponse({ success: false, error: 'No POST data received' });
    }
    // no-cors ke saath content-type 'text/plain' aata hai — JSON.parse same hai
    let req;
    try {
      req = JSON.parse(e.postData.contents);
    } catch(parseErr) {
      return buildResponse({ success: false, error: 'Invalid JSON: ' + parseErr.message });
    }
    const action = req.action;

    result = handleAction(action, req.row || req);

  } catch (err) {
    result = { success: false, error: err.message };
  }
  return buildResponse(result);
}


// ── Shared action handler (used by both doGet + doPost) ──────────
function handleAction(action, rowOrReq) {
  const row = rowOrReq;
  // ── Projects ──
  if      (action === 'addProject')      return addRow('Projects', row);
  else if (action === 'updateProject')   return updateRow('Projects', row);
  else if (action === 'deleteProject')   return softDelete('Projects', row.id, row.deletedBy || 'Unknown');

  // ── Tasks ──
  else if (action === 'addTask')         return addRow('Tasks', row);
  else if (action === 'updateTask')      return updateRow('Tasks', row);
  else if (action === 'deleteTask')      return softDelete('Tasks', row.id, row.deletedBy || 'Unknown');

  // ── Employees ──
  else if (action === 'addEmployee')     return addRow('Employees', row);
  else if (action === 'updateEmployee')  return updateRow('Employees', row);
  else if (action === 'deleteEmployee')  return deleteRow('Employees', row.id);

  // ── Resources ──
  else if (action === 'addResource')     return addRow('Resources', row);
  else if (action === 'updateResource')  return updateRow('Resources', row);
  else if (action === 'deleteResource')  return deleteRow('Resources', row.id);

  // ── Documents ──
  else if (action === 'addDocument')     return addRow('Documents', row);
  else if (action === 'updateDocument')  return updateRow('Documents', row);
  else if (action === 'deleteDocument')  return deleteRow('Documents', row.id);

  // ── Budget ──
  else if (action === 'addBudget')       return addRow('Budget', row);
  else if (action === 'updateBudget')    return updateRow('Budget', row);
  else if (action === 'deleteBudget')    return deleteRow('Budget', row.id);

  // ── Risks ──
  else if (action === 'addRisk')         return addRow('Risks', row);
  else if (action === 'updateRisk')      return updateRow('Risks', row);
  else if (action === 'deleteRisk')      return deleteRow('Risks', row.id);

  // ── Milestones ──
  else if (action === 'addMilestone')    return addRow('Milestones', row);
  else if (action === 'updateMilestone') return updateRow('Milestones', row);
  else if (action === 'deleteMilestone') return deleteRow('Milestones', row.id);

  // ── Users ──
  else if (action === 'addUser')         return addRow('Users', row);
  else if (action === 'updateUser')      return updateRow('Users', row);
  else if (action === 'deleteUser')      return deleteRow('Users', row.id);

  // ── Recycle Bin ──
  else if (action === 'addToRecycleBin')   return addRow('Recycle Bin', row);
  else if (action === 'restoreFromBin')    return restoreFromBin(row.binId || row.id, row.itemType);
  else if (action === 'deleteFromBin')     return deleteRow('Recycle Bin', row.id);
  else if (action === 'restoreItem')       return restoreFromBin(row.binId || row.id, row.itemType);
  else if (action === 'permanentDelete')   return permanentDelete(row.binId || row.id);
  else if (action === 'emptyBin')          return emptyRecycleBin();

  // ── Utility ──
  else if (action === 'setupSheets')     return setupAllSheets();
  else if (action === 'syncAll')         return getAllData();
  else                                   return { success: false, error: 'Unknown action: ' + action };
}

// ── Response builder (JSON output) ───────────────────────────────
function buildResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// ================================================================
//  CRUD HELPERS
// ================================================================

// ── Row Add ───────────────────────────────────────────────────────
function addRow(sheetName, rowData) {
  const ss    = SpreadsheetApp.getActiveSpreadsheet();
  let   sheet = ss.getSheetByName(sheetName) || createSheet(sheetName);

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const newRow  = headers.map(h => {
    const val = rowData[String(h).trim()];
    return (val === undefined || val === null) ? '' : val;
  });
  sheet.appendRow(newRow);
  try { sheet.autoResizeColumns(1, headers.length); } catch(e) {}
  return { success: true, message: 'Row added to ' + sheetName };
}

// ── Row Update ────────────────────────────────────────────────────
function updateRow(sheetName, rowData) {
  const ss    = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return { success: false, error: 'Sheet not found: ' + sheetName };

  const data    = sheet.getDataRange().getValues();
  const headers = data[0].map(h => String(h).trim());
  const idCol   = headers.indexOf('id');
  if (idCol < 0) return { success: false, error: 'No id column found' };

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol]) === String(rowData.id)) {
      const updated = headers.map((h, j) => {
        const val = rowData[h];
        return (val === undefined) ? data[i][j] : (val === null ? '' : val);
      });
      sheet.getRange(i + 1, 1, 1, updated.length).setValues([updated]);
      return { success: true, message: 'Row updated in ' + sheetName };
    }
  }
  // Nahi mila → add kar do
  return addRow(sheetName, rowData);
}

// ── Hard Delete (permanent) ───────────────────────────────────────
function deleteRow(sheetName, id) {
  const ss    = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return { success: false, error: 'Sheet not found' };

  const data  = sheet.getDataRange().getValues();
  const idCol = data[0].map(h => String(h).trim()).indexOf('id');

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol]) === String(id)) {
      sheet.deleteRow(i + 1);
      return { success: true, message: 'Deleted from ' + sheetName };
    }
  }
  return { success: false, error: 'Row not found: ' + id };
}

// ================================================================
//  NEW: RECYCLE BIN — Soft Delete & Restore
// ================================================================

// ── Soft Delete → Recycle Bin mein daalo ─────────────────────────
function softDelete(sheetName, id, deletedBy) {
  const ss    = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return { success: false, error: 'Sheet not found: ' + sheetName };

  const data    = sheet.getDataRange().getValues();
  const headers = data[0].map(h => String(h).trim());
  const idCol   = headers.indexOf('id');

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol]) !== String(id)) continue;

    // Row ka data JSON mein save karo
    const rowObj = {};
    headers.forEach((h, j) => { rowObj[h] = data[i][j]; });

    // Recycle Bin mein add karo
    const binEntry = {
      id:         'bin_' + Date.now(),
      originalId: id,
      itemType:   sheetName,           // e.g. "Projects", "Tasks"
      itemName:   rowObj['name'] || rowObj['desc'] || id,
      deletedBy:  deletedBy,
      deletedAt:  Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMM yyyy HH:mm'),
      data:       JSON.stringify(rowObj) // poora row JSON mein
    };
    addRow('Recycle Bin', binEntry);

    // Original row delete karo
    sheet.deleteRow(i + 1);
    return {
      success:  true,
      message:  id + ' moved to Recycle Bin',
      binEntry: binEntry
    };
  }
  return { success: false, error: 'Row not found: ' + id };
}

// ── Restore from Recycle Bin ──────────────────────────────────────
function restoreFromBin(binId, itemType) {
  const ss      = SpreadsheetApp.getActiveSpreadsheet();
  const binSheet = ss.getSheetByName('Recycle Bin');
  if (!binSheet) return { success: false, error: 'Recycle Bin sheet not found' };

  const data    = binSheet.getDataRange().getValues();
  const headers = data[0].map(h => String(h).trim());
  const idCol   = headers.indexOf('id');
  const dataCol = headers.indexOf('data');
  const typeCol = headers.indexOf('itemType');

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol]) !== String(binId)) continue;

    // JSON data parse karo
    let rowObj;
    try {
      rowObj = JSON.parse(data[i][dataCol]);
    } catch(e) {
      return { success: false, error: 'Could not parse saved data' };
    }

    const targetSheet = data[i][typeCol] || itemType;

    // Original sheet mein wapas daalo
    addRow(targetSheet, rowObj);

    // Recycle Bin se remove karo
    binSheet.deleteRow(i + 1);

    return {
      success:     true,
      message:     'Item restored to ' + targetSheet,
      restoredTo:  targetSheet,
      restoredItem: rowObj
    };
  }
  return { success: false, error: 'Item not found in Recycle Bin' };
}

// ── Permanent Delete from Recycle Bin ────────────────────────────
function permanentDelete(binId) {
  const ss       = SpreadsheetApp.getActiveSpreadsheet();
  const binSheet = ss.getSheetByName('Recycle Bin');
  if (!binSheet) return { success: false, error: 'Recycle Bin not found' };

  const data  = binSheet.getDataRange().getValues();
  const idCol = data[0].map(h => String(h).trim()).indexOf('id');

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol]) === String(binId)) {
      binSheet.deleteRow(i + 1);
      return { success: true, message: 'Permanently deleted' };
    }
  }
  return { success: false, error: 'Not found in Recycle Bin' };
}

// ── Empty Recycle Bin ─────────────────────────────────────────────
function emptyRecycleBin() {
  const ss       = SpreadsheetApp.getActiveSpreadsheet();
  const binSheet = ss.getSheetByName('Recycle Bin');
  if (!binSheet) return { success: false, error: 'Recycle Bin not found' };

  const lastRow = binSheet.getLastRow();
  if (lastRow < 2) return { success: true, message: 'Recycle Bin already empty' };

  // Header row rakho, baaki sab delete karo
  binSheet.deleteRows(2, lastRow - 1);
  return { success: true, message: 'Recycle Bin emptied. ' + (lastRow - 1) + ' item(s) permanently deleted.' };
}

// ================================================================
//  SETUP — Pehli baar run karo: ALL sheets + sample admin user
// ================================================================
function setupAllSheets() {
  const ss      = SpreadsheetApp.getActiveSpreadsheet();
  const created = [];

  Object.keys(HEADERS).forEach(sheetName => {
    let sheet = ss.getSheetByName(sheetName);
    const isNew = !sheet;
    if (isNew) {
      sheet = ss.insertSheet(sheetName);
      created.push(sheetName);
    }

    // Headers SIRF tab set karo jab sheet bilkul nayi ho ya pehli row truly empty ho
    // ⚠️ EXISTING DATA KABHI TOUCH NAHI HOGA
    const firstCellEmpty = sheet.getLastRow() === 0 || 
                           String(sheet.getRange(1, 1).getValue()).trim() === '';
    if (isNew || firstCellEmpty) {
      const headers = HEADERS[sheetName];
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);

      // Navy header styling
      const hRange = sheet.getRange(1, 1, 1, headers.length);
      hRange.setBackground('#0f2340');
      hRange.setFontColor('#ffffff');
      hRange.setFontWeight('bold');
      hRange.setFontSize(11);

      try { sheet.autoResizeColumns(1, headers.length); } catch(e) {}
      sheet.setFrozenRows(1);
    }
    // Agar sheet already hai aur data bhi hai → bilkul kuch mat karo (data safe rahega)

    // Recycle Bin tab ko red color do
    if (sheetName === 'Recycle Bin') {
      sheet.setTabColor('#dc2626');
    }
    // Users tab ko blue color do
    if (sheetName === 'Users') {
      sheet.setTabColor('#2563eb');
    }
  });

  // Default "Sheet1" hata do
  try {
    const def = ss.getSheetByName('Sheet1');
    if (def && ss.getSheets().length > 1) ss.deleteSheet(def);
  } catch(e) {}

  // ── Default Admin User add karo (sirf agar Users sheet empty hai) ──
  const userSheet = ss.getSheetByName('Users');
  if (userSheet && userSheet.getLastRow() < 2) {
    addRow('Users', {
      id:        'admin_001',
      name:      'Admin',
      email:     'admin@ambitionmarine.com',
      password:  'Admin@123',
      role:      'Admin',
      status:    'Active',
      createdAt: new Date().toISOString()
    });
  }

  return {
    success:       true,
    message:       'Setup complete! Sheets: ' + (created.length ? created.join(', ') : 'all already existed'),
    sheetsCreated: created
  };
}

// ── Single sheet create ───────────────────────────────────────────
function createSheet(sheetName) {
  const ss      = SpreadsheetApp.getActiveSpreadsheet();
  const sheet   = ss.insertSheet(sheetName);
  const headers = HEADERS[sheetName] || ['id', 'name', 'status', 'createdAt'];

  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  const hRange = sheet.getRange(1, 1, 1, headers.length);
  hRange.setBackground('#0f2340');
  hRange.setFontColor('#ffffff');
  hRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
  return sheet;
}

// ================================================================
//  UTILITY / TEST FUNCTIONS
//  (Apps Script editor mein directly run kar sakte ho)
// ================================================================

// ▶ Pehli baar yahi run karo — setup + default admin user banega
function runSetup() {
  const result = setupAllSheets();
  Logger.log(JSON.stringify(result));
  SpreadsheetApp.getUi().alert(
    'Setup Complete! ✅\n\n' +
    result.message + '\n\n' +
    '─────────────────────────\n' +
    'Default Admin Login:\n' +
    'Email:    admin@ambitionmarine.com\n' +
    'Password: Admin@123\n\n' +
    '⚠ Users sheet mein password zaroor badlo!\n' +
    '─────────────────────────\n\n' +
    'Ab NAYA deployment banao:\n' +
    '1. Deploy → New Deployment → Web App\n' +
    '2. Execute as: Me\n' +
    '3. Who has access: Anyone  ← ZAROOR "Anyone" ho\n' +
    '4. Deploy → URL copy karo\n' +
    '5. HTML file mein HARDCODED_SHEETS_URL update karo'
  );
}

// ▶ Connection test
function testGetAll() {
  const result = getAllData();
  Logger.log('Projects:  ' + result.projects.length);
  Logger.log('Tasks:     ' + result.tasks.length);
  Logger.log('Employees: ' + result.employees.length);
  Logger.log('Timestamp: ' + result.timestamp);
}

// ▶ Recycle Bin test
function testRecycleBin() {
  // Test: ek demo project add karo, phir soft delete karo, phir restore karo
  addRow('Projects', {
    id: 'test_proj_999', name: 'TEST PROJECT', category: 'Test',
    status: 'Planning', progress: '0', createdAt: new Date().toISOString()
  });
  Logger.log('Added test project');

  const delResult = softDelete('Projects', 'test_proj_999', 'Test Script');
  Logger.log('Soft delete: ' + JSON.stringify(delResult));

  const binData = getSheetData('Recycle Bin');
  Logger.log('Bin items: ' + binData.length);

  if (binData.length > 0) {
    const restoreResult = restoreFromBin(binData[binData.length - 1].id, 'Projects');
    Logger.log('Restore: ' + JSON.stringify(restoreResult));
  }
}

// ▶ Users test — check ki Users sheet mein data hai
function testUsers() {
  const users = getSheetData('Users');
  Logger.log('Total users: ' + users.length);
  users.forEach(u => {
    Logger.log('User: ' + u.name + ' | ' + u.email + ' | Role: ' + u.role + ' | Status: ' + u.status);
  });
}

// ▶ Demo data add karo (optional — test ke liye)
function addDemoData() {
  setupAllSheets();

  addRow('Projects', {
    id: 'demo_proj_1', name: 'MV Resolute Refit', category: 'Refit',
    desc: 'Complete vessel refit project', start: '2025-03-01', end: '2025-08-30',
    budget: '8500000', manager: 'Priya Sharma', status: 'In Progress',
    progress: '72', priority: 'High', createdAt: new Date().toISOString()
  });

  addRow('Employees', {
    id: 'demo_emp_1', name: 'Priya Sharma', empId: 'AM-001',
    role: 'Project Manager', dept: 'Management',
    email: 'priya@ambitionmarine.com', phone: '+91 98765 43210',
    status: 'Active', joining: '2022-01-15',
    skills: 'PMP, Risk Management', createdAt: new Date().toISOString()
  });

  addRow('Tasks', {
    id: 'demo_task_1', name: 'Hull Plating Section E', projectId: 'demo_proj_1',
    assignee: 'Rajan Kumar', priority: 'High', status: 'In Progress',
    due: '2025-06-25', progress: '60', notes: 'Follow procedure MR-2025-04',
    createdAt: new Date().toISOString()
  });

  // Demo Users (test ke liye)
  addRow('Users', {
    id: 'user_002', name: 'Priya Sharma', email: 'priya@ambitionmarine.com',
    password: 'Priya@123', role: 'Manager', status: 'Active',
    createdAt: new Date().toISOString()
  });

  SpreadsheetApp.getUi().alert('Demo data added! ✅\nCheck your sheets.');
}
