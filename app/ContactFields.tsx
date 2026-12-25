type Contact = { taxId: string; contactName: string; contactEmail: string };

export function ContactFields({ value }: { value?: Contact }) {
  return <>
    <label>CNPJ ou CPF (opcional)<input name="taxId" defaultValue={value?.taxId} maxLength={30} /></label>
    <div className="pair">
      <label>Quem envia os documentos<input name="contactName" defaultValue={value?.contactName} required maxLength={120} /></label>
      <label>Email dessa pessoa<input name="contactEmail" type="email" defaultValue={value?.contactEmail} required maxLength={254} /></label>
    </div>
  </>;
}
