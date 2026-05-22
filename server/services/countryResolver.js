/**
 * countryResolver.js
 * Determina las capacidades y bloqueos por país según la matriz de mercados (DeepSeek).
 */

class CountryResolver {
  constructor() {
    this.geoDB = new Map();
    this.cacheTimeout = 3600000; // 1 hora
  }

  async getCapabilities(countryCode) {
    if (!countryCode) return this.resolveCapabilities('UNKNOWN');

    const code = countryCode.toUpperCase();

    // Cache check
    const cached = this.geoDB.get(code);
    if (cached && Date.now() - cached.timestamp < this.cacheTimeout) {
      return cached.data;
    }
    
    // Resolver capacidades
    const capabilities = this.resolveCapabilities(code);
    
    // Cachear
    this.geoDB.set(code, {
      data: capabilities,
      timestamp: Date.now()
    });
    
    return capabilities;
  }

  resolveCapabilities(countryCode) {
    // 🟢 Full LATAM support (Premium)
    if (['AR', 'MX', 'CL', 'PE', 'BR', 'UY', 'EC', 'CR'].includes(countryCode)) {
      return {
        tier: 'premium',
        features: {
          text: true,
          images: { max_size_mb: 10, formats: ['jpg', 'png', 'webp'] },
          voice: { max_duration_sec: 60, formats: ['mp3', 'ogg'] },
          stickers: true,
          buttons: true,
          carousel: { max_items: 10 }
        },
        rate_limits: {
          messages_per_minute: 100,
          messages_per_day: 10000
        }
      };
    }
    
    // 🟡 Text-only markets (Basic)
    if (['US', 'CO'].includes(countryCode)) {
      return {
        tier: 'basic',
        features: {
          text: true,
          images: false,
          voice: false,
          stickers: true,
          buttons: false,
          carousel: false
        },
        rate_limits: {
          messages_per_minute: 50,
          messages_per_day: 5000
        },
        warnings: ['Multimedia no disponible en esta región']
      };
    }
    
    // 🔴 Blocked (GDPR, etc.)
    if (['ES', 'FR', 'IT', 'DE', 'UK', 'PT', 'NL', 'BE'].includes(countryCode)) {
      return {
        tier: 'blocked',
        features: null,
        error: 'API_BLOCKED_GDPR',
        message: 'Servicio no disponible en tu región por regulaciones de privacidad'
      };
    }
    
    // Default: restricted (Resto del mundo)
    return {
      tier: 'restricted',
      features: { text: true },
      rate_limits: {
        messages_per_minute: 10,
        messages_per_day: 100
      }
    };
  }
}

module.exports = new CountryResolver();
