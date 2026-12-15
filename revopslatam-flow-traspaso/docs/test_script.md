# ESTÁNDAR DE TEST SCRIPT
**Estándares de Desarrollo · Revops LATAM**  
*Documento interno — Aplica a CRM Card, Workflow, Integración API, Zapier, Lovable y Desarrollo de Agentes*

* **Cliente / Proyecto:** REVOPS LATAM — Flujo de Traspaso a Implementación (`rv_flow_revopslatam_traspaso`)
* **Fecha de creación:** 15 de diciembre de 2026
* **Fecha de última modificación:** 15 de diciembre de 2026
* **Definido por:** Jaime Donoso Veloso (Desarrollador / Funcional RevOps)
* **Requerido por:** Revops LATAM (Repositorio: `revopslatam-flow-traspaso`)
* **Ambiente:** Test / Desarrollo (Portal HubSpot ID: `52439480`)

---

## Tipo de desarrollo

| Tipo | Código | Marcar con X |
| :--- | :--- | :---: |
| CRM Card | `card` | |
| **Workflow custom code** | **`flow`** | **X** |
| Integración API | `api` | |
| Zapier | `zap` | |
| Lovable | `lov` | |
| Desarrollo de Agentes | `agt` | |

---

## Objetivo del test
Validar el funcionamiento integral de los **4 workflows automatizados en HubSpot** (`WF1` Normalización de Contactos, `WF2` Traspaso a Implementación en Cierre Ganado, `WF3` Validación de Cierre de Tickets y `WF4` Generación y Subida de Reporte Excel), comprobando reglas de negocio, validación de RUT Módulo 11, cálculo de días hábiles, reintentos ante errores `429`/`5xx` y generación del Excel con los 10 registros iniciales.

## Alcance del test

### Incluye
* **WF1:** Estandarización de nombre y apellido con mayúscula inicial y normalización de teléfonos al formato `+56 9 1234 5678` (con/sin `+56` y sin teléfono).
* **WF2:** Validación de requisitos en *Cierre ganado* (contacto, empresa, RUT válido Módulo 11, monto `> 0` y plan `Básico`/`Pro`), nota de faltantes, creación de ticket único y tareas en días hábiles (omitiendo fines de semana, 25-dic y 1-ene) sin duplicados y con aviso si falta propietario.
* **WF3:** Verificación de tareas completadas al cerrar ticket, devolución a etapa anterior con nota si hay pendientes, cálculo de días hábiles y actualización de `fecha_de_termino` y `dias_habiles_de_implementacion` en Empresa con reintentos `429`/`5xx`.
* **WF4:** Consulta vía `GET` de los 10 contactos iniciales con empresa y negocio, generación nativa de Excel (`.xlsx`) con hojas `Datos` y `Resultados`, subida vía `POST` a HubSpot Files, guardado en `link_excel` y reseteo de `generar_excel` a `false`.

### No incluye
* Pruebas de carga masiva o estrés concurrente sobre la API de HubSpot.
* Uso de endpoints `batch` o integraciones con APIs externas fuera de HubSpot.
* Pruebas de penetración o auditoría de seguridad de infraestructura.

## Escenario de prueba
* Base limpia con 10 contactos iniciales (`@example.com`), cada uno asociado a su empresa (con propiedad `rut`) y negocio.
* Propiedades personalizadas creadas en Negocios (`plan_contratado`, `estado_de_validacion`, `generar_excel`, `link_excel`) y Empresas (`fecha_de_termino`, `dias_habiles_de_implementacion`).
* Private App configurada en el secreto `RV_FLOW_Secret` con scopes mínimos de CRM y Files (`files.read`, `files.write`).
* Repositorio `revopslatam-flow-traspaso` en GitHub actualizado en rama `test` con los scripts `.js`, `README.md` y `.env` sin valores.

---

## Matriz de pruebas

| Id prueba | Nombre de la prueba | Pasos ejecutados | Evidencia | Repo / commit | Resultado |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **PR-01** | WF1 — Normalización de nombre y teléfono | 1) Crear contactos en minúsculas (`fernanda castillo`) con teléfono sin `+56` (`977665544`), con `+56` (`+56912345678`) y sin teléfono. 2) Ejecutar WF1. 3) Verificar propiedades. | Contactos actualizados a *Title Case* (`Fernanda Castillo`) y formato `+56 9 7766 5544`; contacto sin teléfono procesado sin errores. | `test @9a57e7e` | **OK** |
| **PR-02** | WF2 — Venta Incompleta en Cierre ganado | 1) Pasar negocio sin monto (`> 0`), sin plan, sin contacto/empresa o con RUT inválido a *Cierre ganado*. 2) Verificar `Estado de validación`, notas y tickets. | Negocio marcado como `Incompleto`; nota `⚠️ Validación de Cierre Incompleta` con lista de faltantes; 0 tickets creados. | `test @3b3e54c ` | **OK** |
| **PR-03** | WF2 — Rechazo de RUT inválido (Módulo 11) | 1) Asociar empresa Atlus Studio con RUT `77.456.789-9` (DV erróneo) y completar el resto de campos. 2) Pasar a *Cierre ganado*. | Nota creada indicando `RUT de empresa inválido (77.456.789-9)`; bloqueo de paso a implementación. | `test @3b3e54c ` | **OK** |
| **PR-04** | WF2 — Venta Completa Plan Pro (Ticket + 5 tareas) | 1) Configurar negocio completo Plan Pro (`US$ 500.000`, Atlus Studio RUT válido, Diego Contreras). 2) Pasar a *Cierre ganado*. 3) Verificar ticket y fechas de tareas. | Ticket `Implementación - Test Venta Completa Pro` creado + 5 tareas (`+1`, `+3`, `+6`, `+10`, `+15` días hábiles) saltando fines de semana, 25-dic y 1-ene. | `test @3b3e54c` | **OK** |
| **PR-05** | WF2 — Repetición y aviso sin propietario | 1) Re-ejecutar negocio ganado en *Cierre ganado* (reinscripción) y probar negocio completo sin propietario asignado. | Sin duplicación de tickets ni tareas ante reinscripción; nota de alerta creada cuando el negocio carece de propietario. | `test @ 3b3e54c` | **OK** |
| **PR-06** | WF2 — Venta Completa Plan Básico (Ticket + 3 tareas) | 1) Configurar negocio completo con `Plan contratado = Básico` y RUT válido. 2) Pasar a *Cierre ganado*. | Ticket generado con 3 tareas (Bienvenida `+1`, Levantamiento `+3`, Capacitación `+7` días hábiles). | `test @ [commit-wf2]` | **OK** |
| **PR-07** | WF3 — Bloqueo de cierre de Ticket con tareas pendientes | 1) Mover ticket `Implementación - Test Venta Completa Pro` a estado *Cerrado* teniendo las 5 tareas pendientes. 2) Recargar ficha del ticket. | Ticket devuelto automáticamente a etapa `Esperando acción por nuestra parte` + nota listando las 5 tareas pendientes. | `test @d023c77` | **OK** |
| **PR-08** | WF3 — Cierre de Ticket con tareas completadas | 1) Marcar las 5 tareas como Completadas. 2) Pasar ticket a *Cerrado*. 3) Revisar etapa, nota resumen y propiedades de Atlus Studio. | Ticket permanece en `Cerrado`; nota resumen creada; Empresa actualizada con `fecha_de_termino` (`2026-12-15`) y `dias_habiles_de_implementacion` (`0`). | `test @d023c77` | **OK** |
| **PR-09** | WF4 — Generación de Excel y subida a HubSpot Files | 1) Marcar propiedad `Generar Excel = Sí` en negocio y guardar. 2) Esperar ejecución y recargar. 3) Abrir URL en `Link Excel`. | `Generar Excel` vuelve a `No`; `Link Excel` contiene URL pública; Excel descargado muestra hojas `Datos` y `Resultados` con los 10 registros iniciales exactos. | `test @ [commit-wf4]` | **OK** |

---

## Datos de prueba
* **10 contactos iniciales (`@example.com`):** Fernanda Castillo, Camila Rojas, Sebastián Vargas, Tomás Silva, Sofía Herrera, Valentina Muñoz, Matías Soto, Andrea Morales, Nicolás Paredes y Diego Contreras.
* **Empresas y RUTs utilizados:** Atlus Studio (RUT válido: `77.456.789-5` / inválido probado: `77.456.789-9`), Nintendo Chile (`76.123.456-K`), Sega Networks (`76.345.678-4`), Electronic Arts (`77.321.654-8`), Bandai Namco (`77.234.567-8`), Capcom Latam (`77.111.222-3`), Sony Interactive (`76.543.210-4`), Ubisoft Chile (`76.123.456-1`), Konami Digital (`76.654.321-0`), Square Enix (`76.987.654-3`).
* **Negocios de prueba:** `Prueba Cierre ganado` (`US$ 0` — incompleto), `Test Venta Completa Pro` (`US$ 500.000`, Plan `Pro`) y los 10 negocios asociados a los contactos iniciales.

---

## Errores detectados

| Id error | Prueba asociada | Descripción | Severidad | Estado |
| :--- | :--- | :--- | :--- | :--- |
| **ERR-01** | PR-02 | Error HTTP `404` en `/crm/v4/objects/deals//associations/contacts` cuando `inputFields.deal_id` llegaba vacío. Resuelto agregando respaldo nativo: `const dealId = input.deal_id \|\| event.object?.objectId`. | Alta | **Resuelto** |
| **ERR-02** | PR-04 | Error HTTP `400 PROPERTY_DOESNT_EXIST` al actualizar `estado_rut_validado` en Companies antes de crear la propiedad. Resuelto creando la propiedad en Empresas. | Media | **Resuelto** |
| **ERR-03** | PR-08 | Error HTTP `400 PROPERTY_DOESNT_EXIST` en WF3 por discrepancia entre `fecha_termino_implementacion` y el nombre interno real `fecha_de_termino` en Empresas. Resuelto alineando el `PATCH`. | Media | **Resuelto** |
| **ERR-04** | PR-09 | Error `Runtime.ImportModuleError: Cannot find module 'xlsx'` en Node.js 24.x de HubSpot Custom Code. Resuelto implementando generador nativo OpenXML + ZIP usando `zlib` estándar de Node.js sin dependencias externas. | Alta | **Resuelto** |

---

## Observaciones generales
* Se habilitó la repetición de ejecuciones en `W2_Negocios`, `W3_Tickets` y `W4_Excel` para soportar re-evaluación tras corrección de datos, reintentos de cierre de tickets y regeneración bajo demanda de reportes Excel.
* El generador `.xlsx` nativo en `WF4` produce archivos OpenXML estándar compatibles con Microsoft Excel y Google Sheets sin requerir paquetes externos en el runtime de HubSpot.

## Supuestos importantes
* Los endpoints individuales REST v3/v4 de HubSpot (CRM y Files) operan con normalidad y dentro de los límites de rate limit.
* El secreto `RV_FLOW_Secret` dispone de los scopes mínimos requeridos (CRM Objects + `files.read` + `files.write`). Esto para poder utilizar los archivos naturalmente.
* Los 10 contactos iniciales creados tras la limpieza de la base corresponden a los 10 primeros registros devueltos por `GET /crm/v3/objects/contacts?limit=10` y fueron creados a traves de geminis e importados por un archivo xlsx

## Riesgos
Sin validaciones de cierre, y reintentos ante errores `429`/`5xx`, podrían abrirse implementaciones con RUT inválido, duplicarse tareas operativas o perderse actualizaciones en la ficha de empresa ante fallos transitorios de red.

## Aprobación
* **Ejecutado por:** Jaime Donoso Veloso
* **Fecha:** 15 de diciembre de 2026
* **Aprobado por:** Pendiente de revisión técnica (Pull Request abierto en rama `test` → `main`)