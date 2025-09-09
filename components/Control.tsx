
import React from 'react';

interface ControlWrapperProps {
  label: string;
  children: React.ReactNode;
}

const ControlWrapper: React.FC<ControlWrapperProps> = ({ label, children }) => (
  <div className="mb-4">
    <label className="block text-sm font-medium text-gray-400 mb-2">{label}</label>
    {children}
  </div>
);

interface InputProps {
  label: string;
  name: string;
  value: string | number;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
  type?: string;
}

export const Input: React.FC<InputProps> = ({ label, name, value, onChange, placeholder, type = "text" }) => (
    <ControlWrapper label={label}>
        <input
            type={type}
            name={name}
            value={value}
            onChange={onChange}
            placeholder={placeholder}
            className="w-full bg-gray-700 border border-gray-600 rounded-md p-2 text-gray-200 focus:ring-2 focus:ring-green-500 focus:border-green-500 transition"
        />
    </ControlWrapper>
);


interface DropdownProps {
  label: string;
  name: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  options: string[];
}

export const Dropdown: React.FC<DropdownProps> = ({ label, name, value, onChange, options }) => (
  <ControlWrapper label={label}>
    <select
      name={name}
      value={value}
      onChange={onChange}
      className="w-full bg-gray-700 border border-gray-600 rounded-md p-2 text-gray-200 focus:ring-2 focus:ring-green-500 focus:border-green-500 transition"
    >
      {options.map(opt => <option key={opt} value={opt}>{opt}</option>)}
    </select>
  </ControlWrapper>
);

interface SliderProps {
  label: string;
  name: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const Slider: React.FC<SliderProps> = ({ label, name, value, min, max, step, onChange }) => (
  <ControlWrapper label={`${label}: ${value}`}>
    <input
      type="range"
      name={name}
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={onChange}
      className="w-full h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-green-500"
    />
  </ControlWrapper>
);

interface RadioGroupProps {
  label: string;
  name: string;
  value: string;
  options: string[];
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const RadioGroup: React.FC<RadioGroupProps> = ({ label, name, value, options, onChange }) => (
  <ControlWrapper label={label}>
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      {options.map(opt => (
        <label key={opt} className="flex items-center space-x-2 text-gray-300 cursor-pointer">
          <input
            type="radio"
            name={name}
            value={opt}
            checked={value === opt}
            onChange={onChange}
            className="form-radio h-4 w-4 text-green-600 bg-gray-700 border-gray-600 focus:ring-green-500"
          />
          <span>{opt}</span>
        </label>
      ))}
    </div>
  </ControlWrapper>
);

interface CheckboxProps {
  label: string;
  name: string;
  checked: boolean;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const Checkbox: React.FC<CheckboxProps> = ({ label, name, checked, onChange }) => (
    <label className="flex items-center space-x-3 text-gray-300 cursor-pointer w-full hover:bg-gray-700/50 p-2 rounded-md transition-colors">
      <input
        type="checkbox"
        name={name}
        checked={checked}
        onChange={onChange}
        className="form-checkbox h-5 w-5 rounded text-green-500 bg-gray-700 border-gray-600 focus:ring-2 focus:ring-offset-0 focus:ring-offset-gray-800 focus:ring-green-500"
      />
      <span>{label}</span>
    </label>
);

interface ColorPickerProps {
    label: string;
    name: string;
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const ColorPicker: React.FC<ColorPickerProps> = ({ label, name, value, onChange }) => (
    <ControlWrapper label={label}>
        <div className="relative w-full h-10 rounded-md border border-gray-600 bg-gray-700 flex items-center px-2">
            <input
                type="color"
                name={name}
                value={value}
                onChange={onChange}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
            <div style={{ backgroundColor: value }} className="w-8 h-8 rounded-md border-2 border-gray-500"></div>
            <span className="ml-3 text-gray-300 font-mono">{value.toUpperCase()}</span>
        </div>
    </ControlWrapper>
);

interface TextAreaProps {
    label: string;
    name: string;
    value: string;
    placeholder: string;
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
}

export const TextArea: React.FC<TextAreaProps> = ({ label, name, value, placeholder, onChange }) => (
    <ControlWrapper label={label}>
        <textarea
            name={name}
            value={value}
            onChange={onChange}
            placeholder={placeholder}
            rows={6}
            className="w-full bg-gray-700 border border-gray-600 rounded-md p-2 text-gray-200 focus:ring-2 focus:ring-green-500 focus:border-green-500 transition"
        />
    </ControlWrapper>
);