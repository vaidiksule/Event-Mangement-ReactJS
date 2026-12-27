"""Regenerates the synthetic statement files used by the tests (fake names and numbers only).

    python3 server/test/fixtures/make_fixtures.py

Requires: openpyxl, reportlab.
"""
import os
from openpyxl import Workbook
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

HERE = os.path.dirname(os.path.abspath(__file__))
out = lambda n: os.path.join(HERE, n)

# ---- 1. bank CSV with a preamble, separate debit / credit columns ----
open(out('bank_hdfc_style.csv'), 'w', encoding='utf-8').write('''Account Statement for XXXX1234
Customer: TEST CUSTOMER

Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
01/12/24,UPI-SURESH JADHAV-sureshj@ybl-HDFC0000001-433412345678-NA,0000433412345678,01/12/24,,"5,000.00","1,05,000.00"
02/12/24,UPI-SWIGGY-swiggy@icici-ICIC0000002-433412345679-ORDER,0000433412345679,02/12/24,452.50,,"1,04,547.50"
03/12/24,ATM WDL 12345 MUMBAI,000012345,03/12/24,"10,000.00",,"94,547.50"
05/12/24,UPI-UNCLE MOHAN-mohan@oksbi-SBIN0000003-433412345680-LOAN,0000433412345680,05/12/24,"2,000.00",,"92,547.50"
10/12/24,"INT.PD:01-10-2024 TO 01-12-2024",000000,10/12/24,,512.00,"93,059.50"
''')

# ---- 2. CSV with one Amount column and a Dr/Cr column (and quoted commas) ----
open(out('bank_amount_drcr.csv'), 'w', encoding='utf-8').write('''Txn Date,Description,Amount,Dr/Cr,Balance
2024-12-01,"UPI/CR/433/RAMESH PATIL/ICIC/ramesh@okicici/Payment",3000.00,CR,53000.00
2024-12-02,"UPI/DR/434/BIG BAZAAR, MUMBAI/HDFC/x@ybl/Groceries",1250.75,DR,51749.25
''')

# ---- 3. Paytm-style: one signed amount column ----
open(out('paytm_style.csv'), 'w', encoding='utf-8').write('''Date,Time,Transaction Details,Your Account,Amount,Status
04/12/2024,10:15:00,Paid to Dr Anil Clinic,HDFC Bank - 1234,- Rs.600,SUCCESS
05/12/2024,18:02:11,Received from Suresh Jadhav,HDFC Bank - 1234,+ Rs.2500,SUCCESS
''')

# ---- 4. XLSX with a title block above the table and real date cells ----
import datetime
wb = Workbook(); ws = wb.active
ws.append(['MY BANK']); ws.append(['Statement 01-Dec-2024 to 31-Dec-2024']); ws.append([])
ws.append(['Txn Date', 'Description', 'Debit', 'Credit', 'Balance'])
ws.append([datetime.datetime(2024, 12, 1), 'NEFT-SURESH JADHAV', None, 7000, 77000])
ws.append([datetime.datetime(2024, 12, 2), 'POS PETROL PUMP', 1500, None, 75500])
wb.save(out('bank.xlsx'))

# ---- 5. PhonePe PDF: multi-line blocks ----
def phonepe(path, one_line=False):
    c = canvas.Canvas(path, pagesize=A4)
    w, h = A4
    y = h - 60
    c.setFont('Helvetica-Bold', 14); c.drawString(40, y, 'PhonePe'); y -= 20
    c.setFont('Helvetica', 10); c.drawString(40, y, 'Transaction Statement for 9876543210'); y -= 16
    c.drawString(40, y, 'Dec 01, 2024 - Dec 31, 2024'); y -= 28
    c.drawString(40, y, 'Date'); c.drawString(150, y, 'Transaction Details'); c.drawString(380, y, 'Type'); c.drawString(460, y, 'Amount'); y -= 24
    rows = [
        ('Dec 05, 2024', '10:32 AM', 'Paid to RAMESH PATIL', 'T2412051032123456789', '434567891234', 'DEBIT', 'Rs.2,000'),
        ('Dec 06, 2024', '07:05 PM', 'Received from SURESH JADHAV', 'T2412061905987654321', '434567891999', 'CREDIT', 'Rs.5,000'),
        ('Dec 07, 2024', '09:00 AM', 'Mobile recharge JIO', 'T2412070900111111111', '434567890000', 'DEBIT', 'Rs.299'),
    ]
    for d, t, desc, tid, utr, typ, amt in rows:
        if one_line:
            c.drawString(40, y, d); c.drawString(150, y, desc); c.drawString(380, y, typ); c.drawString(460, y, amt); y -= 12
            c.drawString(40, y, t); c.drawString(150, y, 'Transaction ID ' + tid); y -= 12
            c.drawString(150, y, 'UTR No. ' + utr); y -= 28
        else:
            c.drawString(40, y, d); y -= 12
            c.drawString(40, y, t); c.drawString(150, y, desc); c.drawString(380, y, typ); c.drawString(460, y, amt); y -= 12
            c.drawString(150, y, 'Transaction ID ' + tid); y -= 12
            c.drawString(150, y, 'UTR No. ' + utr); y -= 12
            c.drawString(150, y, 'Paid by XXXXXX1234'); y -= 24
    c.save()
phonepe(out('phonepe_blocks.pdf'))
phonepe(out('phonepe_oneline.pdf'), one_line=True)

# ---- 6. Bank PDF with columns, wrapped narration; plain and password protected ----
def bankpdf(path, encrypt=None):
    from reportlab.lib.pdfencrypt import StandardEncryption
    enc = StandardEncryption(encrypt, canPrint=1) if encrypt else None
    c = canvas.Canvas(path, pagesize=A4, encrypt=enc)
    w, h = A4
    y = h - 60
    c.setFont('Helvetica-Bold', 12); c.drawString(40, y, 'Statement of Account'); y -= 24
    c.setFont('Helvetica', 9)
    c.drawString(40, y, 'Date'); c.drawString(110, y, 'Narration'); c.drawString(330, y, 'Withdrawal'); c.drawString(400, y, 'Deposit'); c.drawString(470, y, 'Balance'); y -= 16
    c.drawString(110, y, 'Opening Balance'); c.drawString(470, y, '1,00,000.00'); y -= 18
    rows = [
        ('01/12/2024', 'UPI/CR/433412345678/SURESH JADHAV', 'OKHDFC/sureshj@ybl', None, '5,000.00', '1,05,000.00'),
        ('02/12/2024', 'UPI/DR/433412345679/SWIGGY', 'ICICI/swiggy@icici/ORDER', '452.50', None, '1,04,547.50'),
        ('04/12/2024', 'ATM WDL 12345 MUMBAI', None, '10,000.00', None, '94,547.50'),
        ('09/12/2024', 'UPI/DR/433412345680/UNCLE MOHAN', 'SBIN/mohan@oksbi/LOAN', '2,000.00', None, '92,547.50'),
    ]
    for d, n1, n2, wd, dep, bal in rows:
        c.drawString(40, y, d); c.drawString(110, y, n1)
        if wd: c.drawRightString(385, y, wd)
        if dep: c.drawRightString(455, y, dep)
        c.drawRightString(520, y, bal); y -= 11
        if n2: c.drawString(110, y, n2); y -= 11
        y -= 8
    c.save()
bankpdf(out('bank_columns.pdf'))
bankpdf(out('bank_columns_protected.pdf'), encrypt='secret123')
print('fixtures written to', HERE)
