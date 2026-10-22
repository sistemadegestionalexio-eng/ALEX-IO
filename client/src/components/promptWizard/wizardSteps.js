// Datos del wizard -- extraído de PromptWizard.jsx (refactor puro de
// estructura, sin cambio de contenido). BASE_STEPS/INDUSTRY_STEPS son
// datos puros (sin JSX), por eso viven en un .js normal.

export const BASE_STEPS = [
    {
        id: 'business_type',
        title: '¿Qué tipo de negocio tenés?',
        subtitle: 'Esto nos ayuda a adaptar el tono y vocabulario del bot.',
        options: ['Restaurante/Gastronomía', 'Clínica/Salud', 'E-commerce/Tienda Online', 'Inmobiliaria', 'Servicios Profesionales', 'Educación/Cursos', 'Belleza/Estética', 'Agencia de Marketing', 'SaaS/Tech', 'Fitness/Gym', 'Retail/Moda', 'Taller Mecánico/Reparación', 'Otro'],
        allowCustom: true,
        field: 'businessType'
    },
    {
        id: 'objective',
        title: '¿Cuál es el objetivo principal del bot?',
        subtitle: 'El bot se optimizará para lograr este resultado.',
        options: ['Vender productos/servicios', 'Agendar citas/turnos', 'Soporte al cliente (FAQ)', 'Recuperar leads/seguimiento', 'Informar precios y catálogo', 'Tomar pedidos', 'Otro'],
        allowCustom: true,
        field: 'objective'
    },
    {
        id: 'tone',
        title: '¿Qué tono debe usar el bot?',
        subtitle: 'Define la personalidad de tu asistente virtual.',
        options: ['Formal y profesional', 'Cercano y amigable', 'Técnico/Experto', 'Divertido y casual'],
        extras: [
            { label: '¿Tutear o usar usted?', options: ['Tutear (vos/tú)', 'Usted'], field: 'formality' },
            { label: '¿Usar emojis?', options: ['Sí, moderado 😊', 'Sí, muchos 🎉🚀', 'No, sin emojis'], field: 'emojis' }
        ],
        field: 'tone'
    },
    {
        id: 'faqs',
        title: 'Preguntas frecuentes de tus clientes',
        subtitle: 'Escribí las preguntas más comunes y sus respuestas. El bot las aprenderá.',
        type: 'faq_list',
        field: 'faqs'
    },
    {
        id: 'hot_lead_criteria',
        title: '¿Qué es un lead caliente para tu negocio?',
        // 18 julio 2026: antes decía "alta intención de COMPRA" siempre --
        // para una clínica el equivalente real es "querer agendar un
        // turno", no comprar nada. Redactado en neutro (avanzar) para que
        // sirva igual de bien para venta, agendamiento o contratación de
        // servicio, sin necesitar una rama de texto por industria.
        subtitle: 'Definí palabras clave y acciones que demuestran alta intención de avanzar (comprar, agendar, contratar, según tu negocio).',
        type: 'hot_lead',
        field: 'hotLeadCriteria'
    },
    {
        id: 'limits',
        title: 'Reglas y límites del bot',
        subtitle: '¿Qué NO debe hacer o prometer el bot?',
        options: ['No dar precios exactos (derivar a vendedor)', 'No prometer tiempos de entrega', 'Derivar a humano si es complejo', 'No discutir temas sensibles', 'No dar asesoría legal/médica'],
        multiSelect: true,
        extras: [
            { label: '¿Cuándo derivar a un humano?', type: 'text', placeholder: 'Ej: cuando piden reembolso, cuando hay quejas, si no sé la respuesta...', field: 'humanHandoff' }
        ],
        field: 'limits'
    },
    // 1 septiembre 2026 -- Bloque 3 ("lo que el bot puede prometer"), el más
    // importante de todo el wizard según el plan aprobado con el dueño:
    // antes, evitar precios/promos inventados dependía enteramente de que el
    // usuario marcara el checkbox genérico "No dar precios exactos" dentro
    // de `limits` -- sin ningún dato real contra el cual el prompt final (o,
    // más adelante, el validador determinístico) pueda confirmar si un
    // precio mencionado es real o inventado. Estos 3 pasos capturan el dato
    // estructurado real; ver promptWizardRoutes.js para cómo se traduce en
    // una instrucción explícita de "nunca inventes esto" cuando queda vacío.
    {
        id: 'pricing',
        title: '¿Tenés un precio fijo o de referencia que se pueda mencionar?',
        subtitle: 'Esto evita que el bot invente un precio que tu negocio no puede sostener -- si no confirmás nada acá, el prompt le va a decir explícitamente que nunca invente uno.',
        options: ['Sí, precio fijo', 'Sí, pero varía (desde $X)', 'No, siempre se cotiza a medida'],
        extras: [
            { label: 'Precio y qué incluye', type: 'text', placeholder: 'Ej: $15.000, incluye materiales y mano de obra', field: 'pricingFixedDetail', showIf: (a) => a.pricing === 'Sí, precio fijo' },
            { label: 'Precio piso y de qué depende la variación', type: 'text', placeholder: 'Ej: Desde $10.000, varía según metros cuadrados', field: 'pricingFromDetail', showIf: (a) => a.pricing === 'Sí, pero varía (desde $X)' }
        ],
        field: 'pricing'
    },
    {
        id: 'promo',
        title: '¿Tenés alguna promoción, trial o garantía activa AHORA MISMO?',
        subtitle: 'Si dejás "No", el bot nunca va a mencionar ninguna oferta -- evita que invente una promoción que no existe.',
        options: ['Sí', 'No'],
        extras: [
            { label: 'Detalle exacto y hasta cuándo aplica', type: 'text', placeholder: 'Ej: 20% off en la primera consulta, válido hasta fin de mes', field: 'promoDetail', showIf: (a) => a.promo === 'Sí' }
        ],
        field: 'promo'
    },
    {
        id: 'hard_restrictions',
        title: '¿Qué NO puede prometer el bot bajo ninguna circunstancia?',
        subtitle: 'Opcional, pero recomendado. Ej: "no confirmar turnos sin disponibilidad real", "no dar diagnósticos", "no prometer devoluciones sin ver el producto".',
        type: 'key_info',
        fields: [{ label: 'Restricciones duras', placeholder: 'Ej: no confirmar turnos sin disponibilidad real...', field: 'hardRestrictions', multiline: true }],
        field: 'hardRestrictions'
    },
    {
        id: 'info',
        title: 'Información clave de tu negocio',
        subtitle: 'Datos que el bot necesita saber para responder correctamente.',
        type: 'key_info',
        fields: [
            { label: 'Nombre del negocio', placeholder: 'Ej: Café Roma', field: 'businessName', required: true },
            { label: 'Horarios', placeholder: 'Ej: Lunes a Viernes 9 a 18hs', field: 'hours' },
            { label: 'Dirección/Ubicación', placeholder: 'Ej: Av. Corrientes 1234, CABA', field: 'location' },
            { label: 'Redes sociales / Web', placeholder: 'Ej: @caferoma en Instagram', field: 'socials' },
            { label: '¿Quién es tu cliente ideal?', placeholder: 'Ej: Familias del barrio, profesionales de 30-50 años...', field: 'targetCustomer', multiline: true },
            { label: 'Info adicional importante', placeholder: 'Delivery, métodos de pago, políticas...', field: 'extra' }
        ],
        field: 'info'
    }
];

// 17 julio 2026: preguntas reales por industria (no solo un preset que
// precarga los mismos campos genéricos de venta) -- se insertan justo
// después de elegir el tipo de negocio (business_type), aditivo sobre
// BASE_STEPS, sin tocar el resto del flujo. Cada pregunta reusa los tipos
// de step ya soportados por el renderer (options/multiSelect/extras/
// key_info) -- no hace falta un renderer nuevo, solo 2 chicos agregados
// (showIf en extras, multiline en key_info, ver más abajo).
export const INDUSTRY_STEPS = {
    'Clínica/Salud': [
        {
            id: 'medical_specialties',
            title: '¿Qué especialidades o servicios médicos ofrecen?',
            subtitle: 'Ej: Clínica médica, pediatría, cardiología, odontología...',
            type: 'key_info',
            fields: [{ label: 'Especialidades', placeholder: 'Ej: Clínica médica, pediatría, cardiología...', field: 'medicalSpecialties', multiline: true }],
            field: 'medicalSpecialties'
        },
        {
            id: 'insurance_acceptance',
            title: '¿Aceptan obras sociales / prepagas?',
            subtitle: 'El bot necesita saber esto para responder consultas de cobertura.',
            options: ['Sí, varias obras sociales', 'Solo particular', 'Solo un convenio específico'],
            extras: [
                { label: '¿Cuál/es?', type: 'text', placeholder: 'Ej: OSDE, Swiss Medical...', field: 'insuranceDetails', showIf: (a) => a.insuranceAcceptance === 'Solo un convenio específico' }
            ],
            field: 'insuranceAcceptance'
        },
        {
            id: 'medical_disclosure_level',
            title: '¿Qué tan lejos puede llegar el bot con información médica?',
            subtitle: 'Esto no reemplaza la restricción de "No dar asesoría legal/médica" del paso de Reglas -- define solo qué información operativa puede compartir.',
            options: [
                'No, nunca — solo agenda y deriva',
                'Solo confirmar que un resultado está listo para retirar, sin detalle',
                'Sí, información básica ya autorizada por el profesional'
            ],
            field: 'medicalDisclosureLevel'
        },
        {
            id: 'emergency_protocol',
            title: '¿Qué debe hacer el bot ante señales de urgencia?',
            subtitle: 'Ej: "derivar inmediatamente a guardia", "dar el teléfono de emergencias"...',
            type: 'key_info',
            fields: [{ label: 'Protocolo de urgencia', placeholder: 'Ej: Derivar a guardia y dar el teléfono de emergencias...', field: 'emergencyProtocol', multiline: true }],
            field: 'emergencyProtocol'
        }
    ],
    'Restaurante/Gastronomía': [
        {
            id: 'service_modes',
            title: '¿Cómo atienden a los clientes?',
            subtitle: 'Podés elegir más de una opción.',
            options: ['Delivery', 'Retiro en el local', 'Reservas de mesa', 'Solo en el local'],
            multiSelect: true,
            field: 'serviceModes'
        },
        {
            id: 'menu_highlights',
            title: '¿Cuáles son tus platos o productos estrella?',
            subtitle: 'El bot los va a recomendar activamente.',
            type: 'key_info',
            fields: [{ label: 'Platos destacados', placeholder: 'Ej: Milanesa napolitana, pizza a la piedra...', field: 'menuHighlights', multiline: true }],
            field: 'menuHighlights'
        },
        {
            id: 'dietary_options',
            title: '¿Tenés opciones dietéticas especiales?',
            options: ['Vegetariano', 'Vegano', 'Sin TACC', 'Ninguna especial'],
            multiSelect: true,
            field: 'dietaryOptions'
        }
    ],
    'E-commerce/Tienda Online': [
        {
            id: 'catalog_channel',
            title: '¿Dónde está tu catálogo de productos?',
            options: ['Tengo un link de catálogo/tienda', 'Solo tengo fotos/lista, no hay link', 'El bot no necesita mostrar catálogo'],
            extras: [
                { label: 'Pegá el link', type: 'text', placeholder: 'https://...', field: 'catalogLink', showIf: (a) => a.catalogChannel === 'Tengo un link de catálogo/tienda' }
            ],
            field: 'catalogChannel'
        },
        {
            id: 'shipping_policy',
            title: '¿Cuál es tu política de envíos?',
            type: 'key_info',
            fields: [{ label: 'Envíos', placeholder: 'Ej: Envío gratis desde $50.000, entrega en 48-72hs...', field: 'shippingPolicy', multiline: true }],
            field: 'shippingPolicy'
        },
        {
            id: 'payment_methods',
            title: '¿Qué medios de pago aceptás?',
            options: ['Transferencia', 'Efectivo', 'Tarjeta de crédito/débito', 'Mercado Pago', 'Cuotas sin interés'],
            multiSelect: true,
            field: 'paymentMethods'
        },
        {
            id: 'return_policy',
            title: '¿Cuál es tu política de cambios y devoluciones?',
            type: 'key_info',
            fields: [{ label: 'Cambios y devoluciones', placeholder: 'Ej: 10 días para cambios con etiqueta...', field: 'returnPolicy', multiline: true }],
            field: 'returnPolicy'
        }
    ],
    'Inmobiliaria': [
        {
            id: 'operation_types',
            title: '¿Qué tipo de operaciones manejás?',
            options: ['Venta', 'Alquiler', 'Alquiler temporario', 'Inversión'],
            multiSelect: true,
            field: 'operationTypes'
        },
        {
            id: 'zones_covered',
            title: '¿Qué zonas cubrís?',
            type: 'key_info',
            fields: [{ label: 'Zonas', placeholder: 'Ej: CABA zona norte, Zona Oeste GBA...', field: 'zonesCovered' }],
            field: 'zonesCovered'
        },
        {
            id: 'qualification_criteria',
            title: '¿Qué necesitás saber de un cliente para calificarlo?',
            subtitle: 'El bot va a preguntar esto activamente.',
            options: ['Presupuesto', 'Forma de pago', 'Plazo/urgencia', 'Tipo de propiedad buscada'],
            multiSelect: true,
            field: 'qualificationCriteria'
        }
    ],
    // 22 julio 2026: 4 industrias nuevas -- cerrando la brecha detectada
    // entre el contenido de marketing (gimnasio, peluquería/spa, taller
    // mecánico, academia) y las únicas 4 industrias que tenían preguntas
    // reales en el wizard. Bar y Heladería no suman bloque propio a
    // propósito: sus necesidades reales (delivery, reservas, productos
    // destacados) ya las cubre 'Restaurante/Gastronomía' tal cual está.
    'Fitness/Gym': [
        {
            id: 'membership_types',
            title: '¿Qué tipos de planes ofrecés?',
            options: ['Membresía mensual', 'Trimestral/Semestral/Anual', 'Clases sueltas', 'Bono de clases'],
            multiSelect: true,
            field: 'membershipTypes'
        },
        {
            id: 'class_highlights',
            title: '¿Cuáles son tus clases o actividades más destacadas?',
            subtitle: 'El bot las va a recomendar activamente.',
            type: 'key_info',
            fields: [{ label: 'Clases destacadas', placeholder: 'Ej: Yoga, CrossFit, Spinning, Funcional...', field: 'classHighlights', multiline: true }],
            field: 'classHighlights'
        },
        {
            id: 'membership_policy',
            title: '¿Cuál es tu política de pausas y bajas?',
            subtitle: 'Es la pregunta más frecuente en cualquier gimnasio -- conviene que el bot la sepa bien.',
            type: 'key_info',
            fields: [{ label: 'Pausas y bajas', placeholder: 'Ej: Se puede pausar hasta 30 días, baja con 10 días de aviso...', field: 'membershipPolicy', multiline: true }],
            field: 'membershipPolicy'
        }
    ],
    'Belleza/Estética': [
        {
            id: 'service_menu',
            title: '¿Qué servicios ofrecés?',
            type: 'key_info',
            fields: [{ label: 'Servicios', placeholder: 'Ej: Corte, color, manicura, tratamientos faciales...', field: 'serviceMenu', multiline: true }],
            field: 'serviceMenu'
        },
        {
            id: 'booking_policy',
            title: '¿Cómo se reserva un turno?',
            options: ['Turno fijo por servicio', 'Se ofrece franja horaria a elegir', 'Requiere seña/depósito para reservar'],
            extras: [
                { label: '¿Cuánto es la seña?', type: 'text', placeholder: 'Ej: $5.000 o 50% del servicio', field: 'depositAmount', showIf: (a) => a.bookingPolicy === 'Requiere seña/depósito para reservar' }
            ],
            field: 'bookingPolicy'
        },
        {
            id: 'cancellation_policy',
            title: '¿Tenés política de cancelación?',
            type: 'key_info',
            fields: [{ label: 'Cancelación', placeholder: 'Ej: Cancelar con 24hs de anticipación o se pierde la seña...', field: 'cancellationPolicy', multiline: true }],
            field: 'cancellationPolicy'
        }
    ],
    'Educación/Cursos': [
        {
            id: 'course_catalog',
            title: '¿Qué cursos o clases ofrecés?',
            type: 'key_info',
            fields: [{ label: 'Cursos', placeholder: 'Ej: Inglés, guitarra, piano, portugués...', field: 'courseCatalog', multiline: true }],
            field: 'courseCatalog'
        },
        {
            id: 'course_modality',
            title: '¿Cómo es la modalidad de cursada?',
            options: ['Presencial', 'Online', 'Híbrido'],
            multiSelect: true,
            field: 'courseModality'
        },
        {
            id: 'enrollment_policy',
            title: '¿Cómo funciona la inscripción y el pago?',
            type: 'key_info',
            fields: [{ label: 'Inscripción y pago', placeholder: 'Ej: Matrícula inicial + cuota mensual, sin matrícula, clases sueltas...', field: 'enrollmentPolicy', multiline: true }],
            field: 'enrollmentPolicy'
        }
    ],
    'Taller Mecánico/Reparación': [
        {
            id: 'repair_services',
            title: '¿Qué tipo de servicios ofrecés?',
            options: ['Mecánica general', 'Chapa y pintura', 'Service/mantenimiento', 'Electricidad del automotor', 'Gomería'],
            multiSelect: true,
            field: 'repairServices'
        },
        {
            id: 'quote_policy',
            title: '¿Cómo funciona el presupuesto?',
            options: ['Presupuesto gratis, se cobra el service después', 'Se cobra la revisión inicial', 'Depende del trabajo'],
            field: 'quotePolicy'
        },
        {
            id: 'quote_requirements',
            title: '¿Qué necesitás del cliente para armar un presupuesto?',
            subtitle: 'El bot va a pedir esto activamente antes de derivar a un presupuesto real.',
            options: ['Marca y modelo del vehículo', 'Año', 'Descripción del problema', 'Fotos del daño'],
            multiSelect: true,
            field: 'quoteRequirements'
        }
    ]
};

export function buildSteps(businessType) {
    const extra = INDUSTRY_STEPS[businessType];
    if (!extra) return BASE_STEPS; // el resto de las opciones + "Otro" sin cambios
    const idx = BASE_STEPS.findIndex(s => s.id === 'business_type');
    return [...BASE_STEPS.slice(0, idx + 1), ...extra, ...BASE_STEPS.slice(idx + 1)];
}
