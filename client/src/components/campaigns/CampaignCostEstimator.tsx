import React from 'react';
import { AlertCircle, CheckCircle, CreditCard } from 'lucide-react';
import { safeLocaleNumber } from '../../utils/format';

export default function CampaignCostEstimator({ recipientsCount, currentBalance, onConfirm, onBuyCredits }) {
    const isSufficient = currentBalance >= recipientsCount;

    return (
        <div className="bg-slate-800 p-6 rounded-xl border border-slate-700 shadow-lg mb-6">
            <h3 className="text-lg font-bold text-white mb-4">Resumen de Campaña</h3>
            
            <div className="flex flex-col space-y-3 mb-6">
                <div className="flex justify-between items-center bg-slate-900/50 p-3 rounded-lg border border-slate-800">
                    <span className="text-slate-400 text-sm">Destinatarios totales</span>
                    <span className="text-white font-bold">{(recipientsCount ?? 0).toLocaleString()}</span>
                </div>
                
                <div className="flex justify-between items-center bg-slate-900/50 p-3 rounded-lg border border-slate-800">
                    <span className="text-slate-400 text-sm">Costo de la campaña</span>
                    <span className="text-amber-400 font-bold">{(recipientsCount ?? 0).toLocaleString()} créditos</span>
                </div>

                <div className="flex justify-between items-center bg-slate-900/50 p-3 rounded-lg border border-slate-800">
                    <span className="text-slate-400 text-sm">Tu saldo actual</span>
                    <span className={`${isSufficient ? 'text-emerald-400' : 'text-red-400'} font-bold`}>
                        {(currentBalance ?? 0).toLocaleString()} créditos
                    </span>
                </div>
            </div>

            {!isSufficient ? (
                <div className="bg-red-900/20 border border-red-900 p-4 rounded-lg flex flex-col gap-3">
                    <div className="flex items-start gap-2">
                        <AlertCircle className="text-red-400 flex-shrink-0 mt-0.5" size={18} />
                        <div>
                            <p className="text-red-300 font-bold text-sm">Saldo insuficiente</p>
                            <p className="text-red-400/80 text-xs mt-1">
                                Te faltan {safeLocaleNumber((recipientsCount || 0) - (currentBalance || 0))} créditos para realizar este envío.
                            </p>
                        </div>
                    </div>
                    <button 
                        onClick={onBuyCredits}
                        className="w-full mt-2 bg-red-600 hover:bg-red-500 text-white font-bold py-2 rounded-lg flex items-center justify-center gap-2 transition-colors"
                    >
                        <CreditCard size={16} /> Comprar Créditos ($49)
                    </button>
                </div>
            ) : (
                <button 
                    onClick={onConfirm}
                    className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3 rounded-lg flex items-center justify-center gap-2 transition-colors shadow-lg shadow-emerald-900/20"
                >
                    <CheckCircle size={18} /> Confirmar Envío ({recipientsCount} créditos)
                </button>
            )}
        </div>
    );
}
