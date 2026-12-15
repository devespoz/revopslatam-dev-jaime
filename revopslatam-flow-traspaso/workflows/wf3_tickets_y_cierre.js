const HUBSPOT_API = 'https://api.hubapi.com';
// ID de la etapa anterior en el Pipeline de Asistencia a la que vuelve si faltan tareas
// (Ajusta '3' al ID real de la etapa previa a "Cerrado" en tu portal)
const PREVIOUS_STAGE_ID = '3';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Fetch con reintentos automáticos ante HTTP 429 (Rate Limit) y 5xx (Errores de servidor)
async function hsFetchWithRetry(path, token, options = {}, maxRetries = 3) {
  let attempt = 0;
  while (true) {
    const res = await fetch(`${HUBSPOT_API}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });

    if (res.ok) {
      return res.json();
    }

    const shouldRetry = res.status === 429 || (res.status >= 500 && res.status <= 599);
    if (shouldRetry && attempt < maxRetries) {
      attempt++;
      const retryAfterHeader = res.headers.get('Retry-After');
      const waitMs = retryAfterHeader
        ? parseInt(retryAfterHeader, 10) * 1000
        : Math.pow(2, attempt) * 500;
      await sleep(waitMs);
      continue;
    }

    const errText = await res.text();
    throw new Error(`HubSpot API ${res.status} en ${path}: ${errText}`);
  }
}

// Calcula la cantidad de días hábiles transcurridos entre dos fechas (excluye sábados, domingos, 25-dic y 1-ene)
function countBusinessDays(startDate, endDate) {
  const start = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()));
  const end = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate()));

  if (end <= start) return 0;

  let count = 0;
  const cursor = new Date(start.getTime());
  while (cursor < end) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dayOfWeek = cursor.getUTCDay();
    const month = cursor.getUTCMonth() + 1;
    const dayOfMonth = cursor.getUTCDate();

    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const isHoliday = (month === 12 && dayOfMonth === 25) || (month === 1 && dayOfMonth === 1);

    if (!isWeekend && !isHoliday) {
      count++;
    }
  }
  return count;
}

exports.main = async (event) => {
  const token = process.env.RV_FLOW_Secret;
  if (!token) throw new Error('Falta el secreto RV_FLOW_Secret');

  const input = event.inputFields || {};
  const ticketId = input.ticket_id || event.object?.objectId;
  if (!ticketId) throw new Error('No se recibió el ID del ticket (ticketId)');

  const ticketSubject = input.ticket_subject || `Ticket #${ticketId}`;
  const createDateRaw = input.create_date;

  // 1. Obtener todas las tareas asociadas al Ticket
  const tasksAssoc = await hsFetchWithRetry(
    `/crm/v4/objects/tickets/${ticketId}/associations/tasks`,
    token
  );
  const taskIds = (tasksAssoc.results || []).map((r) => String(r.toObjectId));

  const pendingTasks = [];
  let completedCount = 0;

  for (const tId of taskIds) {
    const taskData = await hsFetchWithRetry(
      `/crm/v3/objects/tasks/${tId}?properties=hs_task_subject,hs_task_status`,
      token
    );
    const status = String(taskData.properties?.hs_task_status || '').toUpperCase();
    const subject = taskData.properties?.hs_task_subject || `Tarea #${tId}`;

    if (status === 'COMPLETED') {
      completedCount++;
    } else {
      pendingTasks.push(`${subject} (${status || 'SIN_ESTADO'})`);
    }
  }

  // 2. Caso A: Falta al menos una tarea por completar
  if (pendingTasks.length > 0) {
    const pendingListHtml = pendingTasks.map((t) => `• ${t}`).join('<br>');
    const noteBody = `<strong>⚠️ No es posible cerrar el ticket de implementación</strong><br>Aún existen tareas pendientes asociadas a este ticket:<br>${pendingListHtml}<br><br>El ticket ha sido devuelto a la etapa anterior.`;

    // Crear nota en el Ticket
    await hsFetchWithRetry('/crm/v3/objects/notes', token, {
      method: 'POST',
      body: JSON.stringify({
        properties: {
          hs_timestamp: new Date().toISOString(),
          hs_note_body: noteBody,
        },
        associations: [
          {
            to: { id: String(ticketId) },
            types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 228 }], // Nota -> Ticket
          },
        ],
      }),
    });

    // Devolver el Ticket a la etapa anterior
    await hsFetchWithRetry(`/crm/v3/objects/tickets/${ticketId}`, token, {
      method: 'PATCH',
      body: JSON.stringify({
        properties: {
          hs_pipeline_stage: PREVIOUS_STAGE_ID,
        },
      }),
    });

    return {
      outputFields: {
        estado_cierre: 'Incompleto',
        tareas_pendientes: pendingTasks.join(', '),
        dias_habiles: 0,
      },
    };
  }

  // 3. Caso B: Todas las tareas están completadas
  const now = new Date();
  const startDate = createDateRaw ? new Date(createDateRaw) : now;
  const businessDaysDuration = countBusinessDays(startDate, now);

  // Fecha de término en medianoche UTC (formato requerido por propiedades Date de HubSpot)
  const endDateMidnightUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  ).toISOString();

  // Buscar Empresa asociada al Ticket para actualizar fecha de término y días hábiles
  const companyAssoc = await hsFetchWithRetry(
    `/crm/v4/objects/tickets/${ticketId}/associations/companies`,
    token
  );
  const companyIds = (companyAssoc.results || []).map((r) => String(r.toObjectId));
  const primaryCompanyId = companyIds[0] || '';

  if (primaryCompanyId) {
    await hsFetchWithRetry(`/crm/v3/objects/companies/${primaryCompanyId}`, token, {
      method: 'PATCH',
      body: JSON.stringify({
        properties: {
          fecha_de_termino: endDateMidnightUtc,
          dias_habiles_de_implementacion: businessDaysDuration,
        },
      }),
    });
  }

  // Crear Nota resumen de cierre en el Ticket (y en la Empresa si existe)
  const summaryHtml = `<strong>✅ Implementación Finalizada — ${ticketSubject}</strong><br>• <strong>Tareas completadas:</strong> ${completedCount} de ${taskIds.length}<br>• <strong>Fecha de término:</strong> ${endDateMidnightUtc.slice(0, 10)}<br>• <strong>Duración total:</strong> ${businessDaysDuration} día(s) hábil(es)`;

  const noteAssociations = [
    {
      to: { id: String(ticketId) },
      types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 228 }], // Nota -> Ticket
    },
  ];
  if (primaryCompanyId) {
    await hsFetchWithRetry(`/crm/v3/objects/companies/${primaryCompanyId}`, token, {
      method: 'PATCH',
      body: JSON.stringify({
        properties: {
          fecha_de_termino: endDateMidnightUtc,
          dias_habiles_de_implementacion: businessDaysDuration,
        },
      }),
    });
  }

  await hsFetchWithRetry('/crm/v3/objects/notes', token, {
    method: 'POST',
    body: JSON.stringify({
      properties: {
        hs_timestamp: now.toISOString(),
        hs_note_body: summaryHtml,
      },
      associations: noteAssociations,
    }),
  });

  return {
    outputFields: {
      estado_cierre: 'Completado',
      tareas_pendientes: '',
      dias_habiles: businessDaysDuration,
    },
  };
};