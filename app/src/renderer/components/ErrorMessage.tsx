import React from 'react';
import ExclamationTriangleIcon from './icons/ExclamationTriangleIcon';
import XMarkIcon from './icons/XMarkIcon';

interface ErrorMessageProps {
  message: string;
  onClose?: () => void;
}

const ErrorMessage: React.FC<ErrorMessageProps> = ({ message, onClose }) => {
  return (
    <div className="flex items-center justify-between p-4 m-3 transition-all duration-200 rounded-lg border border-[#F26D00] bg-[#FFF1E5] [box-shadow:0_2px_10px_0_rgba(30,35,46,0.10)]">
      <div className="flex items-center space-x-3">
        <ExclamationTriangleIcon className="h-5 w-5 text-[#914100] flex-shrink-0" />
        <span className="text-sm font-medium text-[#914100]">{message}</span>
      </div>
      {onClose && (
        <button
          onClick={onClose}
          className="ml-2 text-[#914100] hover:text-[#F26D00] rounded-full p-1 hover:bg-[#F26D00]/10 transition-colors"
        >
          <XMarkIcon className="h-5 w-5" />
        </button>
      )}
    </div>
  );
};

export default ErrorMessage;