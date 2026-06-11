const { PDFParse } = require('pdf-parse');
const PDFDocument = require('pdfkit');

async function extractTextFromPDF(buffer) {
    let parser = null;
    try {
        parser = new PDFParse({ data: buffer });
        const data = await parser.getText();
        // Basic cleanup: remove excessive whitespace
        return (data.text || '').replace(/\s+/g, ' ').trim();
    } catch (error) {
        console.error('Error parsing PDF:', error);
        throw new Error('Failed to extract text from PDF');
    } finally {
        if (parser) {
            await parser.destroy().catch(() => null);
        }
    }
}

module.exports = { extractTextFromPDF };

async function generateQuotePDF({ clientName, companyName, items, totalAmount, currency = 'USD' }) {
    return new Promise((resolve, reject) => {
        try {
            const doc = new PDFDocument({ margin: 50 });
            const buffers = [];

            doc.on('data', buffers.push.bind(buffers));
            doc.on('end', () => {
                const pdfData = Buffer.concat(buffers);
                resolve(pdfData);
            });
            doc.on('error', reject);

            // Título
            doc.fontSize(25).font('Helvetica-Bold').text('COTIZACIÓN', { align: 'right', color: '#2c3e50' });
            doc.moveDown();

            // Empresa
            doc.fontSize(14).font('Helvetica-Bold').text(companyName || 'Nuestra Empresa');
            doc.fontSize(10).font('Helvetica').text(`Fecha: ${new Date().toLocaleDateString()}`);
            doc.moveDown(2);

            // Cliente
            doc.fontSize(12).font('Helvetica-Bold').text('Preparado para:');
            doc.fontSize(12).font('Helvetica').text(clientName || 'Cliente Valorizado');
            doc.moveDown(2);

            // Tabla de Items
            doc.fontSize(12).font('Helvetica-Bold');
            doc.text('Descripción', 50, doc.y, { width: 300 });
            doc.text('Monto', 400, doc.y, { align: 'right' });
            doc.moveDown(0.5);

            doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
            doc.moveDown(0.5);

            doc.font('Helvetica').fontSize(11);
            if (items && Array.isArray(items)) {
                items.forEach(item => {
                    const y = doc.y;
                    doc.text(item.description, 50, y, { width: 300 });
                    doc.text(`${item.amount} ${currency}`, 400, y, { align: 'right' });
                    doc.moveDown();
                });
            } else {
                doc.text('Servicios detallados', 50, doc.y, { width: 300 });
                doc.text(`${totalAmount} ${currency}`, 400, doc.y, { align: 'right' });
                doc.moveDown();
            }

            doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
            doc.moveDown();

            // Total
            doc.fontSize(14).font('Helvetica-Bold');
            doc.text('Total Estimado:', 250, doc.y, { width: 150, align: 'right' });
            doc.text(`${totalAmount} ${currency}`, 400, doc.y, { align: 'right', color: '#27ae60' });

            // Pie de página
            doc.moveDown(4);
            doc.fontSize(10).font('Helvetica-Oblique').fillColor('grey').text('Esta cotización es generada automáticamente y tiene una validez de 15 días.', { align: 'center' });

            doc.end();
        } catch (error) {
            reject(error);
        }
    });
}

module.exports = { extractTextFromPDF, generateQuotePDF };
