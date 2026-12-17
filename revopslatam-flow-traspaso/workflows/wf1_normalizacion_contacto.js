/**
 * Workflow 1: Normalización y Validación de Contactos
 * Entradas (inputFields): firstname, lastname, phone
 * Salidas (outputFields): clean_firstname, clean_lastname, clean_phone, phone_status
 */

function toTitleCase(str) {
if (!str || typeof str !== 'string') return '';
return str
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) => word.charAt(0).toLocaleUpperCase('es-CL') + word.slice(1))
    .join(' ');
}

function normalizeChileanPhone(rawPhone) {
if (!rawPhone || typeof rawPhone !== 'string') {
    return { formatted: '', status: 'VACIO' };
}

  // Eliminar espacios, guiones, paréntesis y signo +
const digitsOnly = rawPhone.replace(/\D/g, '');

if (!digitsOnly) {
    return { formatted: '', status: 'VACIO' };
}

// Caso 1: 9 dígitos empezando con 9 (ej: 987654321 -> +56 9 8765 4321)
if (/^9\d{8}$/.test(digitsOnly)) {
    const formatted = `+56 ${digitsOnly[0]} ${digitsOnly.slice(1, 5)} ${digitsOnly.slice(5)}`;
    return { formatted, status: 'VALIDO' };
}

// Caso 2: 11 dígitos empezando con 569 (ej: 56912345678 -> +56 9 1234 5678)
if (/^569\d{8}$/.test(digitsOnly)) {
    const local = digitsOnly.slice(2);
    const formatted = `+56 ${local[0]} ${local.slice(1, 5)} ${local.slice(5)}`;
    return { formatted, status: 'VALIDO' };
    }

    // No cumple formato móvil chileno estándar: conservar valor limpio sin romper flujo
    return { formatted: rawPhone.trim(), status: 'FORMATO_NO_CHILENO' };
}

exports.main = async (event) => {
    const { firstname = '', lastname = '', phone = '' } = event.inputFields || {};

    const cleanFirstname = toTitleCase(firstname);
    const cleanLastname = toTitleCase(lastname);
    const { formatted: cleanPhone, status: phoneStatus } = normalizeChileanPhone(phone);

    console.log('Resultado normalización contacto:', {
        cleanFirstname,
        cleanLastname,
        cleanPhone,
        phoneStatus,
    });

    return {
        outputFields: {
        clean_firstname: cleanFirstname,
        clean_lastname: cleanLastname,
        clean_phone: cleanPhone,
        phone_status: phoneStatus,
        },
    };
};