/**
 * Workflow 2 - Pasos 3 y 4: Creación de Ticket de Implementación y Tareas por Plan (sin duplicados)
 * Secretos requeridos: RV_FLOW_Secret
 * Entradas (inputFields): deal_id, deal_name, deal_owner_id, plan_contratado, company_id, contact_id
 * Salidas (outputFields): ticket_id, ticket_creado, tareas_creadas
 */

const HUBSPOT_API = 'https://api.hubapi.com';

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

// Calcula fecha sumando N días hábiles (excluye sábados, domingos, 25-dic y 1-ene)
function addBusinessDays(startDate, businessDaysToAdd) {
    const date = new Date(startDate.getTime());
    date.setUTCHours(14, 0, 0, 0);

    let added = 0;
    while (added < businessDaysToAdd) {
        date.setUTCDate(date.getUTCDate() + 1);
        const dayOfWeek = date.getUTCDay(); // 0 = Domingo, 6 = Sábado
        const month = date.getUTCMonth() + 1; // 1..12
        const dayOfMonth = date.getUTCDate();

        const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
        const isHoliday = (month === 12 && dayOfMonth === 25) || (month === 1 && dayOfMonth === 1);

        if (!isWeekend && !isHoliday) {
        added++;
        }
    }
    return date.toISOString();
}

async function createNoteOnObject(objectType, objectId, associationTypeId, htmlBody, token) {
    await hsFetch('/crm/v3/objects/notes', token, {
        method: 'POST',
        body: JSON.stringify({
        properties: {
            hs_timestamp: new Date().toISOString(),
            hs_note_body: htmlBody,
        },
        associations: [
            {
            to: { id: String(objectId) },
            types: [
                {
                associationCategory: 'HUBSPOT_DEFINED',
                associationTypeId,
                },
            ],
            },
        ],
        }),
    });
}

exports.main = async (event) => {
    const token = process.env.RV_FLOW_Secret;
    if (!token) throw new Error('Falta el secreto RV_FLOW_Secret');

    const {
        deal_id: dealId,
        deal_name: dealName = 'Sin nombre',
        deal_owner_id: dealOwnerId = '',
        plan_contratado: planContratado = '',
        company_id: companyId = '',
        contact_id: contactId = '',
    } = event.inputFields || {};

    // --- PASO 3: Verificar si ya existe un Ticket asociado al Negocio (Idempotencia) ---
    const ticketSubject = `Implementación - ${dealName}`;
    const existingTicketsAssoc = await hsFetch(
        `/crm/v4/objects/deals/${dealId}/associations/tickets`,
        token
    );
    const existingTicketIds = (existingTicketsAssoc.results || []).map((r) => String(r.toObjectId));

    let ticketId = '';
    let ticketCreated = false;

    if (existingTicketIds.length > 0) {
        for (const id of existingTicketIds) {
        const tData = await hsFetch(`/crm/v3/objects/tickets/${id}?properties=subject`, token);
        if ((tData.properties?.subject || '').startsWith('Implementación -')) {
            ticketId = id;
            break;
        }
        }
    }

    if (!ticketId) {
        const associations = [
        {
            to: { id: String(dealId) },
            types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 28 }], // Ticket -> Negocio
        },
        ];
        if (companyId) {
        associations.push({
            to: { id: String(companyId) },
            types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 26 }], // Ticket -> Empresa
        });
        }
        if (contactId) {
        associations.push({
            to: { id: String(contactId) },
            types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 16 }], // Ticket -> Contacto
        });
        }

        const ticketProperties = {
        subject: ticketSubject,
        hs_pipeline: '0',
        hs_pipeline_stage: '1',
        content: `Ticket de implementación generado automáticamente para el plan ${planContratado}.`,
        };
        if (dealOwnerId) {
        ticketProperties.hubspot_owner_id = String(dealOwnerId);
        }

        const newTicket = await hsFetch('/crm/v3/objects/tickets', token, {
        method: 'POST',
        body: JSON.stringify({
            properties: ticketProperties,
            associations,
        }),
        });

        ticketId = String(newTicket.id);
        ticketCreated = true;
    }

    // --- PASO 4: Crear Tareas según el Plan asociadas al Ticket (sin duplicados) ---
    const isPro = String(planContratado).trim().toLowerCase() === 'pro';
    const taskPlan = isPro
        ? [
            { title: 'Bienvenida', days: 1 },
            { title: 'Levantamiento', days: 3 },
            { title: 'Configuración', days: 6 },
            { title: 'Capacitación', days: 10 },
            { title: 'Revisión', days: 15 },
        ]
        : [
            { title: 'Bienvenida', days: 1 },
            { title: 'Levantamiento', days: 3 },
            { title: 'Capacitación', days: 7 },
        ];

    const existingTasksAssoc = await hsFetch(
        `/crm/v4/objects/tickets/${ticketId}/associations/tasks`,
        token
    );
    const existingTaskIds = (existingTasksAssoc.results || []).map((r) => String(r.toObjectId));
    const existingSubjects = new Set();

    for (const tId of existingTaskIds) {
        const taskObj = await hsFetch(`/crm/v3/objects/tasks/${tId}?properties=hs_task_subject`, token);
        if (taskObj.properties?.hs_task_subject) {
        existingSubjects.add(taskObj.properties.hs_task_subject.trim());
        }
    }

    const now = new Date();
    let createdTasksCount = 0;

    for (const item of taskPlan) {
        const subject = `${item.title} - ${dealName}`;
        if (existingSubjects.has(subject)) {
        continue;
        }

        const dueDateIso = addBusinessDays(now, item.days);
        const taskProps = {
        hs_task_subject: subject,
        hs_task_body: `Tarea de implementación (${planContratado}): ${item.title}.`,
        hs_timestamp: dueDateIso,
        hs_task_status: 'NOT_STARTED',
        hs_task_priority: 'MEDIUM',
        hs_task_type: 'TODO',
        };
        if (dealOwnerId) {
        taskProps.hubspot_owner_id = String(dealOwnerId);
        }

        await hsFetch('/crm/v3/objects/tasks', token, {
        method: 'POST',
        body: JSON.stringify({
            properties: taskProps,
            associations: [
            {
                to: { id: String(ticketId) },
                types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 230 }], // Tarea -> Ticket
            },
            ],
        }),
        });
        createdTasksCount++;
    }

    // Si el negocio no tenía propietario asignado, dejar nota de aviso en el Ticket y en el Negocio
    if (!dealOwnerId) {
        const warningMsg =
        '<strong>⚠️ Aviso de Asignación:</strong> El negocio no tenía un propietario asignado al momento del cierre; las tareas de implementación se crearon sin responsable.';
        await createNoteOnObject('tickets', ticketId, 228, warningMsg, token); // Nota -> Ticket
        await createNoteOnObject('deals', dealId, 214, warningMsg, token); // Nota -> Negocio
    }

    return {
        outputFields: {
        ticket_id: ticketId,
        ticket_creado: ticketCreated,
        tareas_creadas: createdTasksCount,
        },
    };
};