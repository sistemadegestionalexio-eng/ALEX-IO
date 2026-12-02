// channelIcons.js — mapeo compartido de canal → ícono/label, extraído de
// LiveChat.jsx (getPlatformIcon) para reusarlo también en las tarjetas
// del Kanban de CrmProTab.jsx (ver plan de rediseño enterprise del CRM).
//
// Dos formas de uso:
// - getChannelIcon(channel): channel es el valor ya resuelto server-side
//   (lead.channel, armado en crmProService.js a partir de
//   whatsapp_sessions.provider) -- la fuente más confiable, un lead
//   siempre tiene UN canal real de origen.
// - getPlatformIconFromContent(content): fallback legacy, igual al de
//   LiveChat.jsx, para el prefijo "[platform] texto" dentro de un
//   mensaje cuando no hay `channel` resuelto (ej. vistas que solo tienen
//   el texto crudo del mensaje, no el lead completo).
import React from 'react';
import { MessageCircle, Facebook, Instagram, Globe as GlobeIcon, Smartphone, Send, Phone } from 'lucide-react';

const CHANNEL_ICON = {
    whatsapp: MessageCircle,
    messenger: Facebook,
    instagram: Instagram,
    web: GlobeIcon,
    webchat: GlobeIcon,
    telegram: Send,
    tiktok: Smartphone,
    line: MessageCircle,
    discord: MessageCircle,
    kakao: MessageCircle,
    qq: MessageCircle,
    // 1 dic 2026: dialer -- el único canal que no es un mensaje entrante,
    // es una llamada saliente del dialer de IA (ver crmProService.js,
    // inferChannelFromInstanceId). Sin esto caía en el ícono/label de
    // WhatsApp por default, que es justo lo que se estaba corrigiendo.
    dialer: Phone,
};

const CHANNEL_LABEL = {
    whatsapp: 'WhatsApp',
    messenger: 'Messenger',
    instagram: 'Instagram',
    web: 'Web',
    webchat: 'Web',
    telegram: 'Telegram',
    tiktok: 'TikTok',
    line: 'LINE',
    discord: 'Discord',
    kakao: 'Kakao',
    qq: 'QQ',
    dialer: 'Llamada',
};

export function getChannelIcon(channel, size = 14) {
    const Icon = CHANNEL_ICON[String(channel || '').toLowerCase()] || MessageCircle;
    return <Icon size={size} />;
}

// labelOverrides: mapa { channel: 'texto' } que vino de
// GET /api/crm/labels (business_settings.crm_labels.channels) -- 2 dic
// 2026, el dueño pidió que estos textos sean configurables, no fijos en
// el código. Sin overrides (o si el canal no está en el mapa) cae en el
// default de siempre.
export function getChannelLabel(channel, labelOverrides) {
    const key = String(channel || '').toLowerCase();
    return labelOverrides?.[key] || CHANNEL_LABEL[key] || 'WhatsApp';
}

// Fallback legacy -- mismo comportamiento que LiveChat.jsx's
// getPlatformIcon/cleanContent, para vistas que solo tienen el texto
// crudo del mensaje.
export function getPlatformIconFromContent(content, size = 14) {
    if (!content) return <MessageCircle size={size} />;
    if (content.startsWith('[messenger]')) return <Facebook size={size} />;
    if (content.startsWith('[instagram]')) return <Instagram size={size} />;
    if (content.startsWith('[web]')) return <GlobeIcon size={size} />;
    if (content.startsWith('[tiktok]')) return <Smartphone size={size} />;
    return <MessageCircle size={size} />; // Default WhatsApp
}

export function cleanPlatformContent(content) {
    if (!content) return '';
    if (content.startsWith('[')) {
        return content.replace(/^\[(messenger|instagram|web|tiktok|whatsapp|AUDIO)\]\s*/i, '');
    }
    return content;
}
