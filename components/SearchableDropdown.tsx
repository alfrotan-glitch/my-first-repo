
import React, { useState, useRef, useEffect } from 'react';

interface SearchableDropdownProps {
  label: string;
  name: string;
  value: string;
  onChange: (name: string, value:string) => void;
  options: string[];
  placeholder?: string;
}

const SearchableDropdown: React.FC<SearchableDropdownProps> = ({ label, name, value, onChange, options, placeholder = "Select..." }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setSearchTerm('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredOptions = options.filter(option =>
    option.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const handleSelect = (option: string) => {
    onChange(name, option);
    setIsOpen(false);
    setSearchTerm('');
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearchTerm(e.target.value);
    if (!isOpen) setIsOpen(true);
  };

  const displayedValue = value && value !== 'None' ? value : placeholder;

  const toggleOpen = () => {
    setIsOpen(!isOpen);
    if (isOpen) {
        setSearchTerm('');
    }
  }

  return (
    <div className="mb-4">
      <label className="block text-sm font-medium text-gray-400 mb-2">{label}</label>
      <div className="relative" ref={dropdownRef}>
        <button
          type="button"
          onClick={toggleOpen}
          className="w-full bg-gray-700 border border-gray-600 rounded-md p-2 text-left text-gray-200 focus:ring-2 focus:ring-green-500 focus:border-green-500 transition flex justify-between items-center"
        >
          <span className="truncate">{displayedValue}</span>
          <svg className={`w-5 h-5 transform transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
        </button>

        {isOpen && (
          <div className="absolute z-20 mt-1 w-full bg-gray-800 border border-gray-600 rounded-md shadow-lg max-h-60 flex flex-col">
            <div className="p-2 border-b border-gray-700">
              <input
                type="text"
                placeholder="Search..."
                value={searchTerm}
                onChange={handleInputChange}
                className="w-full bg-gray-900 border border-gray-700 rounded-md p-2 text-gray-200 focus:ring-1 focus:ring-green-500"
                autoFocus
              />
            </div>
            <ul className="py-1 overflow-y-auto custom-scrollbar">
              {filteredOptions.length > 0 ? (
                filteredOptions.map(opt => (
                  <li
                    key={opt}
                    onClick={() => handleSelect(opt)}
                    className={`px-4 py-2 text-sm text-gray-300 hover:bg-green-600 hover:text-white cursor-pointer ${value === opt ? 'bg-green-700' : ''}`}
                  >
                    {opt}
                  </li>
                ))
              ) : (
                <li className="px-4 py-2 text-sm text-gray-500">No results found</li>
              )}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
};

export default SearchableDropdown;