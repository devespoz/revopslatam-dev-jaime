/**
 * Workflow 2 - Paso 2: Validación de Negocio Ganado (Traspaso a Implementación)
 * Entradas (inputFields): deal_id, amount, plan_contratado
 * Salidas (outputFields): estado_validacion, company_id, contact_id, faltantes
 */

const HUBSPOT_API = 'https://api.hubapi.com';

function validateChileanRUT(rawRut) {
    if (!rawRut || typeof rawRut !== 'string') return false;
    const cleaned = rawRut.replace(/[^0-9kK]/g, '').toUpperCase();
    if (!/^\d{7,8}[0-9K]$/.test(cleaned)) return false;

    const body = cleaned.slice(0, -1);
    const dvProvided = cleaned.slice(-1);

    let sum = 0;
    let multiplier = 2;
    for (let i = body.length - 1; i >= 0; i--) {
        sum += parseInt(body[i], 10) * multiplier;
        multiplier = multiplier === 7 ? 2 : multiplier + 1;
    }

    const remainder = 11 - (sum % 11);
    const dvExpected = remainder === 11 ? '0' : remainder === 10 ? 'K' : String(remainder);
    return dvProvided === dvExpected;
}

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
    const dealId = input.deal_id || event.object?.objectId;
    if (!dealId) throw new Error('No se recibió el ID del negocio (dealId)');

    const {
        amount,
        plan_contratado: planContratado = '',
    } = input;

    const missing = [];

    // 1. Validar Monto > 0
    const numericAmount = parseFloat(amount);
    if (isNaN(numericAmount) || numericAmount <= 0) {
        missing.push('Monto del negocio mayor a cero');
    }

    // 2. Validar Plan contratado (Básico o Pro)
    const cleanPlan = String(planContratado || '').trim();
    if (!['Básico', 'Basico', 'Pro'].includes(cleanPlan)) {
        missing.push('Plan contratado (Básico o Pro)');
    }

    // 3. Consultar Contactos asociados al Negocio
    const contactAssoc = await hsFetch(
        `/crm/v4/objects/deals/${dealId}/associations/contacts`,
        token
    );
    const contactIds = (contactAssoc.results || []).map((r) => String(r.toObjectId));
    const primaryContactId = contactIds[0] || '';
    if (!primaryContactId) {
        missing.push('Contacto asociado al negocio');
    }

    // 4. Consultar Empresas asociadas al Negocio y validar RUT
    const companyAssoc = await hsFetch(
        `/crm/v4/objects/deals/${dealId}/associations/companies`,
        token
    );
    const companyIds = (companyAssoc.results || []).map((r) => String(r.toObjectId));
    const primaryCompanyId = companyIds[0] || '';

    if (!primaryCompanyId) {
        missing.push('Empresa asociada al negocio');
        missing.push('RUT válido de la empresa (sin empresa asociada)');
    } else {
        const companyData = await hsFetch(
        `/crm/v3/objects/companies/${primaryCompanyId}?properties=name,rut,estado_rut_validado`,
        token
        );
        const rawRut = companyData.properties?.rut || '';
        const isRutValid = validateChileanRUT(rawRut);

        // Sincronizar el check estado_rut_validado en la empresa
        await hsFetch(`/crm/v3/objects/companies/${primaryCompanyId}`, token, {
        method: 'PATCH',
        body: JSON.stringify({
            properties: { estado_rut_validado: isRutValid },
        }),
        });

        if (!isRutValid) {
        missing.push(
            rawRut
            ? `RUT de empresa inválido (${rawRut})`
            : 'RUT de la empresa faltante'
        );
        }
    }

    const isComplete = missing.length === 0;
    const estadoValidacion = isComplete ? 'Completo' : 'Incompleto';

    // 5. Si está Incompleto, crear una Nota asociada al Negocio detallando lo que falta
    if (!isComplete) {
        const noteLines = missing.map((item) => `• ${item}`).join('<br>');
        const noteBody = `<strong>⚠️ Validación de Cierre Incompleta</strong><br>Faltan los siguientes requisitos para iniciar la implementación:<br>${noteLines}`;

        await hsFetch('/crm/v3/objects/notes', token, {
        method: 'POST',
        body: JSON.stringify({
            properties: {
            hs_timestamp: new Date().toISOString(),
            hs_note_body: noteBody,
            },
            associations: [
            {
                to: { id: String(dealId) },
                types: [
                {
                    associationCategory: 'HUBSPOT_DEFINED',
                    associationTypeId: 214, // Nota -> Negocio
                },
                ],
            },
            ],
        }),
        });
    }

    return {
        outputFields: {
        estado_validacion: estadoValidacion,
        company_id: primaryCompanyId,
        contact_id: primaryContactId,
        faltantes: missing.join(', '),
        },
    };
};