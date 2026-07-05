export const safeNumber = (val, decimals = 2) => {
    const num = Number(val);
    return isNaN(num) ? '0' : num.toFixed(decimals);
};

export const safeDate = (val) => {
    if (!val) return '-';
    try {
        const d = new Date(val);
        return isNaN(d.getTime()) ? '-' : d.toLocaleDateString();
    } catch {
        return '-';
    }
};

export const safeCurrency = (val, currency = 'USD') => {
    const num = Number(val);
    if (isNaN(num)) return '$0.00';
    try {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: currency
        }).format(num);
    } catch {
        return `$${num.toFixed(2)}`;
    }
};

export const safePercent = (val, decimals = 1) => {
    const num = Number(val);
    return isNaN(num) ? '0%' : `${num.toFixed(decimals)}%`;
};

export const safeLocaleNumber = (val) => {
    const num = Number(val);
    if (isNaN(num)) return '0';
    try {
        return num.toLocaleString();
    } catch {
        return String(num);
    }
};

export const safeDateTime = (val) => {
    if (!val) return '-';
    try {
        const d = new Date(val);
        return isNaN(d.getTime()) ? '-' : d.toLocaleString();
    } catch {
        return '-';
    }
};
