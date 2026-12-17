/**
 * Workflow 4 - Paso 6: Generación nativa de Excel (.xlsx con hojas "Datos" y "Resultados") y subida a HubSpot Files
 * Runtime: HubSpot Custom Code (Node.js 24.x) - Cero dependencias externas (usa zlib nativo)
 * Secretos requeridos: RV_FLOW_Secret (requiere scope 'files' además de CRM)
 * Entradas (inputFields): deal_id
 * Salidas (outputFields): file_url, total_registros
 */

const zlib = require('zlib');

const HUBSPOT_API = 'https://api.hubapi.com';
const FILES_FOLDER_PATH = '/reportes-implementacion';

// --- Generador nativo de archivos .xlsx (OpenXML + ZIP sin dependencias externas) ---
function escapeXml(val) {
    return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(index) {
    let s = '';
    let n = index + 1;
    while (n > 0) {
        const rem = (n - 1) % 26;
        s = String.fromCharCode(65 + rem) + s;
        n = Math.floor((n - 1) / 26);
    }
    return s;
}

function buildWorksheetXml(headers, rows) {
    let xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    xml += '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';

  // Fila 1: Encabezados
    xml += '<row r="1">';
    headers.forEach((h, cIdx) => {
        const ref = `${colLetter(cIdx)}1`;
        xml += `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(h)}</t></is></c>`;
    });
    xml += '</row>';

  // Filas de datos
    rows.forEach((rowObj, rIdx) => {
    const rowNum = rIdx + 2;
    xml += `<row r="${rowNum}">`;
    headers.forEach((h, cIdx) => {
        const ref = `${colLetter(cIdx)}${rowNum}`;
        const val = rowObj[h];
        if (typeof val === 'number' && !Number.isNaN(val)) {
            xml += `<c r="${ref}"><v>${val}</v></c>`;
        } else {
            xml += `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(val)}</t></is></c>`;
        }
        });
        xml += '</row>';
    });

    xml += '</sheetData></worksheet>';
    return xml;
}

// Tabla CRC32 para empaquetado ZIP estándar
const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[i] = c;
    }
    return table;
})();

function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(files) {
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const rawBuf = Buffer.from(file.content, 'utf8');
    const compressedBuf = zlib.deflateRawSync(rawBuf);
    const checksum = crc32(rawBuf);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // compression: deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x21, 12); // mod date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressedBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localChunks.push(localHeader, nameBuf, compressedBuf);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // compression: deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x21, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressedBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedBuf.length;
}

    const centralDir = Buffer.concat(centralChunks);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localChunks, centralDir, eocd]);
}

function generateXlsxBuffer(sheets) {
    const contentTypes =
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        sheets
        .map(
            (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
        )
        .join('') +
        '</Types>';

    const rootRels =
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>';

    const workbookXml =
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets>' +
        sheets
        .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join('') +
        '</sheets></workbook>';

    const workbookRels =
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets
        .map(
            (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
        )
        .join('') +
        '</Relationships>';

    const zipEntries = [
        { name: '[Content_Types].xml', content: contentTypes },
        { name: '_rels/.rels', content: rootRels },
        { name: 'xl/workbook.xml', content: workbookXml },
        { name: 'xl/_rels/workbook.xml.rels', content: workbookRels },
    ];

    sheets.forEach((s, i) => {
        zipEntries.push({
        name: `xl/worksheets/sheet${i + 1}.xml`,
        content: buildWorksheetXml(s.headers, s.rows),
        });
    });

    return createZipBuffer(zipEntries);
}

// --- Lógica de negocio HubSpot ---
async function hsFetch(path, token, options = {}) {
    const res = await fetch(`${HUBSPOT_API}${path}`, {
        ...options,
        headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
        },
    });
    if (!res.ok) {
        const errText = await res.text();
        throw new Error(`HubSpot API ${res.status} en ${path}: ${errText}`);
    }
    return res.json();
}

exports.main = async (event) => {
    const token = process.env.RV_FLOW_Secret;
    if (!token) throw new Error('Falta el secreto RV_FLOW_Secret');

    const input = event.inputFields || {};
    const triggerDealId = input.deal_id || event.object?.objectId;
    if (!triggerDealId) throw new Error('No se recibió el ID del negocio (dealId)');

    // 1. Consultar vía API (GET) los 10 contactos iniciales con sus asociaciones a empresas y negocios
    const contactsRes = await hsFetch(
        '/crm/v3/objects/contacts?limit=10&properties=firstname,lastname,email,phone&associations=companies,deals',
        token
    );

    const contacts = contactsRes.results || [];
    const hojaDatos = [];
    const hojaResultados = [];

  // 2. Recorrer cada uno de los 10 contactos y obtener su Empresa y Negocio asociados
    for (const contact of contacts) {
    const cProps = contact.properties || {};
    const fullName =
    [cProps.firstname, cProps.lastname].filter(Boolean).join(' ').trim() || 'Sin nombre';
    const email = cProps.email || '';
    const phone = cProps.phone || '';

    let companyId = contact.associations?.companies?.results?.[0]?.id || '';
        if (!companyId) {
        const compAssoc = await hsFetch(
            `/crm/v4/objects/contacts/${contact.id}/associations/companies`,
            token
        );
        companyId = (compAssoc.results || [])[0]?.toObjectId || '';
    }

    let companyName = '';
    let companyRut = '';
        if (companyId) {
        const compData = await hsFetch(
            `/crm/v3/objects/companies/${companyId}?properties=name,rut`,
            token
        );
        companyName = compData.properties?.name || '';
        companyRut = compData.properties?.rut || '';
        }

        let dealId = contact.associations?.deals?.results?.[0]?.id || '';
        if (!dealId) {
        const dealAssoc = await hsFetch(
            `/crm/v4/objects/contacts/${contact.id}/associations/deals`,
            token
        );
        dealId = (dealAssoc.results || [])[0]?.toObjectId || '';
        }

        let dealName = '';
        let dealAmount = 0;
        let dealPlan = '';
        let validationStatus = 'Sin negocio';

        if (dealId) {
        const dealData = await hsFetch(
            `/crm/v3/objects/deals/${dealId}?properties=dealname,amount,plan_contratado,estado_de_validacion`,
            token
        );
        const dProps = dealData.properties || {};
        dealName = dProps.dealname || '';
        dealAmount = dProps.amount ? Number(dProps.amount) : 0;
        dealPlan = dProps.plan_contratado || '';
        validationStatus = dProps.estado_de_validacion || 'Pendiente';
        }

        hojaDatos.push({
        Contacto: fullName,
        Correo: email,
        Teléfono: phone,
        Empresa: companyName,
        RUT: companyRut,
        Negocio: dealName,
        Monto: dealAmount,
        Plan: dealPlan,
        });

        hojaResultados.push({
        Contacto: fullName,
        Empresa: companyName,
        Negocio: dealName,
        'Estado de Validación': validationStatus,
        });
    }

    // 3. Generar el archivo .xlsx nativamente con las dos hojas solicitadas
    const excelBuffer = generateXlsxBuffer([
        {
        name: 'Datos',
        headers: ['Contacto', 'Correo', 'Teléfono', 'Empresa', 'RUT', 'Negocio', 'Monto', 'Plan'],
        rows: hojaDatos,
        },
        {
        name: 'Resultados',
        headers: ['Contacto', 'Empresa', 'Negocio', 'Estado de Validación'],
        rows: hojaResultados,
        },
    ]);

    // 4. Subir vía API (POST) a HubSpot Files
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const fileName = `reporte_implementacion_${timestamp}.xlsx`;

    const formData = new FormData();
    const fileBlob = new Blob([excelBuffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    formData.append('file', fileBlob, fileName);
    formData.append('folderPath', FILES_FOLDER_PATH);
    formData.append(
        'options',
        JSON.stringify({
        access: 'PUBLIC_INDEXABLE',
        overwrite: false,
        duplicateValidationStrategy: 'NONE',
        duplicateValidationScope: 'ENTIRE_PORTAL',
        })
    );

    const uploadRes = await fetch(`${HUBSPOT_API}/files/v3/files`, {
        method: 'POST',
        headers: {
        Authorization: `Bearer ${token}`,
        },
        body: formData,
    });

    if (!uploadRes.ok) {
        const uploadErr = await uploadRes.text();
        throw new Error(`Error subiendo Excel a HubSpot Files (${uploadRes.status}): ${uploadErr}`);
    }

    const uploadedFile = await uploadRes.json();
    const fileUrl = uploadedFile.url || '';

    // 5. Guardar enlace en "link_excel" y devolver "generar_excel" a false (PATCH)
    await hsFetch(`/crm/v3/objects/deals/${triggerDealId}`, token, {
        method: 'PATCH',
        body: JSON.stringify({
        properties: {
            link_excel: fileUrl,
            generar_excel: false,
        },
        }),
    });

    return {
        outputFields: {
        file_url: fileUrl,
        total_registros: hojaDatos.length,
        },
    };
};