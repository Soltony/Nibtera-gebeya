/**
 * Audit script: finds loans whose repaymentStatus contradicts the money math.
 *
 *  - "PAID_BUT_SHORT":  repaymentStatus = 'Paid' but repaidAmount < calculated total
 *  - "UNPAID_BUT_COVERED": repaymentStatus = 'Unpaid' but repaidAmount >= calculated total
 *
 * Uses the same calculateTotalRepayable() the reports page uses, as of today.
 *
 * Run:  npx tsx -r tsconfig-paths/register scripts/audit-repayment-consistency.ts
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { calculateTotalRepayable } from '../src/lib/loan-calculator';

const prisma = new PrismaClient();

async function main() {
    const [loans, taxConfigs] = await Promise.all([
        prisma.loan.findMany({
            where: { repaymentStatus: { in: ['Paid', 'Unpaid'] } },
            include: {
                product: true,
                payments: { orderBy: { date: 'asc' } },
                installments: { orderBy: { installmentNumber: 'asc' } },
            },
        }),
        prisma.tax.findMany(),
    ]);

    const today = new Date();
    const paidButShort: any[] = [];
    const unpaidButCovered: any[] = [];

    for (const loan of loans) {
        const totals = calculateTotalRepayable(loan as any, loan.product as any, taxConfigs as any, today);
        const repaid = loan.repaidAmount || 0;
        const diff = Math.round((totals.total - repaid) * 100) / 100;

        if (loan.repaymentStatus === 'Paid' && diff > 0.01) {
            paidButShort.push({
                loanId: loan.id,
                borrowerId: loan.borrowerId,
                product: loan.product.name,
                loanAmount: loan.loanAmount,
                repaid,
                calcTotal: totals.total,
                short: diff,
                serviceFee: totals.serviceFee,
                interest: totals.interest,
                penalty: totals.penalty,
                tax: totals.tax,
                installments: loan.installments.length,
                payments: loan.payments.length,
            });
        } else if (loan.repaymentStatus === 'Unpaid' && diff <= 0.01) {
            unpaidButCovered.push({
                loanId: loan.id,
                borrowerId: loan.borrowerId,
                product: loan.product.name,
                loanAmount: loan.loanAmount,
                repaid,
                calcTotal: totals.total,
                over: -diff,
            });
        }
    }

    console.log(`Total loans checked: ${loans.length}`);
    console.log(`\n=== PAID but repaid < calculated total: ${paidButShort.length} ===`);
    let totalShortfall = 0;
    for (const l of paidButShort) {
        totalShortfall += l.short;
        console.log(
            `${l.loanId} | ${l.product} | principal=${l.loanAmount.toFixed(2)} repaid=${l.repaid.toFixed(2)} calcTotal=${l.calcTotal.toFixed(2)} SHORT=${l.short.toFixed(2)} | fee=${l.serviceFee.toFixed(2)} int=${l.interest.toFixed(2)} pen=${l.penalty.toFixed(2)} tax=${l.tax.toFixed(2)} | inst=${l.installments} pays=${l.payments}`
        );
    }
    console.log(`TOTAL UNCOLLECTED (Paid loans): ${totalShortfall.toFixed(2)} ETB`);

    console.log(`\n=== UNPAID but repaid >= calculated total: ${unpaidButCovered.length} ===`);
    for (const l of unpaidButCovered) {
        console.log(
            `${l.loanId} | ${l.product} | principal=${l.loanAmount.toFixed(2)} repaid=${l.repaid.toFixed(2)} calcTotal=${l.calcTotal.toFixed(2)} over=${l.over.toFixed(2)}`
        );
    }

    await prisma.$disconnect();
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
