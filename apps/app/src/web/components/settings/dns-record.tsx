import { CopyInput } from "@dirstack/ui/copy-input"
import { Label } from "@dirstack/ui/label"
import { useId } from "react"

interface DnsRecordFieldProps {
  label: string
  value: string
}

function DnsRecordField({ label, value }: DnsRecordFieldProps) {
  const id = useId()

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <CopyInput id={id} value={value} className="font-mono" />
    </div>
  )
}

interface DnsRecordProps {
  record: { type: string; name: string; value: string }
}

/** The record to publish, with each part ready to copy into a DNS provider. */
export function DnsRecord({ record }: DnsRecordProps) {
  return (
    <div className="flex flex-col gap-3">
      <DnsRecordField label="Type" value={record.type} />
      <DnsRecordField label="Name" value={record.name} />
      <DnsRecordField label="Value" value={record.value} />
    </div>
  )
}
