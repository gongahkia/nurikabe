import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

const EMPTY_OPTION = "__huh_empty_option__";

type Props = {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
};

export function FlatSelect({
  label,
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  className,
}: Props) {
  const hasEmptyOption = options.some((option) => option.value === "");
  return (
    <Select
      value={hasEmptyOption && !value ? EMPTY_OPTION : value}
      onValueChange={(next) => onValueChange(next === EMPTY_OPTION ? "" : next)}
      disabled={disabled}
    >
      <SelectTrigger
        aria-label={label}
        className={cn(
          "w-full rounded-none border-border bg-background shadow-none data-[size=default]:h-10",
          className,
        )}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className="rounded-none border-border shadow-none [&_[data-radix-select-viewport]]:p-0">
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value || EMPTY_OPTION}
            className="h-9 rounded-none px-3 pr-8 font-normal shadow-none outline-none focus:bg-muted data-[highlighted]:bg-muted"
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
